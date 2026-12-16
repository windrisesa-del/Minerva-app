from __future__ import annotations

import io
import json
import re
import unicodedata
import uuid
import zipfile
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import (
    AnswerAttempt,
    Assignment,
    AssignmentFolder,
    AssignmentItem,
    AuditLog,
    ClassRoom,
    Enrollment,
    Question,
    Student,
    Submission,
    Teacher,
)


ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".pdf", ".docx", ".txt", ".json"}
SPEC_STEMS = {"题目", "题干", "试卷", "assignment", "paper", "questions", "标准答案", "参考答案"}
SKIP_NAMES = {".ds_store", "thumbs.db", "desktop.ini"}
MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_TOTAL_BYTES = 80 * 1024 * 1024
MAX_FILES = 200
MIME_BY_SUFFIX = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
    ".json": "application/json",
}
OFFICIAL_QUESTION_TYPES = {"objective", "subjective", "mixed"}
OFFICIAL_QUESTION_SOURCES = {"extracted", "completed"}
OFFICIAL_QUESTION_REQUIRED = (
    "position",
    "question_type",
    "max_score",
    "stem",
    "standard_answer",
    "rubric",
)
UPLOADS_DIR = Path(__file__).resolve().parents[1] / ".data" / "uploads"


GENERIC_FOLDER_NAMES = {
    "提交",
    "作业",
    "学生作业",
    "未批改",
    "submissions",
    "submission",
    "work",
    "files",
    "images",
    "photos",
    "scan",
    "scans",
    "inbox",
}


@dataclass
class IncomingFile:
    original_name: str
    content: bytes
    relative_path: str = ""

    def __post_init__(self) -> None:
        if not self.relative_path:
            self.relative_path = self.original_name.replace("\\", "/")


@dataclass(frozen=True)
class RosterStudent:
    id: str
    name: str
    student_number: str | None


@dataclass(frozen=True)
class StudentIdentity:
    name: str | None = None
    number: str | None = None


# Bare Chinese labels need a recognizable surname. Other names can use “姓名_”.
COMMON_SURNAMES = frozenset(
    "王李张刘陈杨黄赵吴周徐孙马朱胡林郭何高罗郑梁谢宋唐许韩邓曹彭曾萧肖田董袁潘于蒋蔡余杜叶程苏"
    "魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝"
    "龚邵万钱戴严莫孔向汤傅康文樊邢易梅乔章包常覃邸房郎关欧区单解仇"
)
NUMBER_LABEL = re.compile(r"^(?:学号[\s:_-]*([A-Za-z0-9]{1,80})|([0-9]{1,80}))(?=$|[\s_.-]|[\u3400-\u9fff])")
NAME_LABEL = re.compile(r"^姓名[\s:_-]+")
NON_NAME_ENDINGS = (
    "老师", "教师", "同学", "班级", "小组", "试卷", "作业", "答卷", "答案", "扫描", "扫描件",
    "答题卡", "封面", "复印件", "图片", "照片", "页", "习题", "练习", "资料",
    "数学", "语文", "英语", "物理", "化学", "生物", "地理", "历史",
)


def path_parts(path: str) -> list[str]:
    return [part for part in path.replace("\\", "/").strip("/").split("/") if part]


def sanitize_relative_path(raw: str | None, fallback_name: str) -> str:
    candidate = (raw or "").replace("\\", "/").strip()
    parts = [part for part in candidate.split("/") if part and part not in {".", ".."}]
    if parts:
        return "/".join(parts)
    fallback_parts = [part for part in fallback_name.replace("\\", "/").split("/") if part and part not in {".", ".."}]
    return "/".join(fallback_parts) if fallback_parts else Path(fallback_name).name


def should_skip_import_path(relative_path: str) -> bool:
    parts = path_parts(relative_path)
    if not parts:
        return True
    if any(part == "__MACOSX" or part.startswith("._") for part in parts):
        return True
    name = parts[-1]
    if name.startswith("~$"):
        return True
    return name.lower() in SKIP_NAMES


def first_token(label: str) -> str | None:
    stem = Path(label.replace("\\", "/")).stem.strip()
    if not stem:
        return None
    token = re.split(r"[\s_\-]+", stem, maxsplit=1)[0].strip()
    return token or None


def _is_generic_folder(name: str) -> bool:
    normalized = name.strip().casefold()
    if normalized in {item.casefold() for item in GENERIC_FOLDER_NAMES}:
        return True
    compact = re.sub(r"[\s_-]+", "", normalized)
    # Package revisions often carry a trailing note, such as
    # ``A组_作业包(优化)`` or ``作业包（第二版）``. The note still describes the
    # package folder, not a student folder, so ignore it for classification.
    compact = re.sub(r"(?:\([^()]*\)|（[^（）]*）)+$", "", compact)
    return compact.endswith(("作业包", "assignmentpackage", "homeworkpackage"))


def is_spec_file(path: str) -> bool:
    parts = path_parts(path)
    if not parts:
        return False
    if Path(parts[-1]).stem.strip().lower() not in SPEC_STEMS:
        return False
    return all(_is_generic_folder(part) for part in parts[:-1])


def _looks_like_student_number(token: str, by_number: dict[str, list[RosterStudent]]) -> bool:
    if not token:
        return False
    if token.casefold() in by_number:
        return True
    return token.isdigit()


def match_work_file(
    relative_path: str,
    students: list[RosterStudent],
) -> tuple[RosterStudent | None, str | None]:
    by_number: dict[str, list[RosterStudent]] = defaultdict(list)
    for student in students:
        number = (student.student_number or "").strip()
        if number:
            by_number[number.casefold()].append(student)

    parts = path_parts(relative_path)
    if not parts:
        return None, "无法识别文件路径"
    parents = parts[:-1]
    filename = parts[-1]

    haystacks = [*reversed(parents), Path(filename).stem]
    name_hits = [
        student
        for haystack in haystacks
        if haystack and not _is_generic_folder(haystack)
        for student in students
        if len(student.name.strip()) >= 2 and student.name.strip().casefold() in haystack.casefold()
    ]
    name_hit_ids = {student.id for student in name_hits}
    unique_name_match = next((student for student in name_hits if len(name_hit_ids) == 1), None)

    def resolve_number(token: str) -> tuple[RosterStudent | None, str | None]:
        matches = by_number.get(token.casefold(), [])
        if len(matches) == 1:
            matched = matches[0]
            if unique_name_match is not None and unique_name_match.id != matched.id:
                return None, f"文件名中的学号 {token} 与姓名 {unique_name_match.name} 指向不同学生"
            return matched, None
        if not matches and unique_name_match is not None:
            return unique_name_match, None
        if not matches:
            return None, f"学号 {token} 不在所选班级中"
        return None, f"学号 {token} 对应多名学生"

    for parent in reversed(parents):
        if _is_generic_folder(parent):
            continue
        token = first_token(parent)
        if not token or not _looks_like_student_number(token, by_number):
            continue
        return resolve_number(token)

    token = first_token(filename)
    if token and _looks_like_student_number(token, by_number):
        return resolve_number(token)

    for haystack in haystacks:
        if not haystack or _is_generic_folder(haystack):
            continue
        folded = haystack.casefold()
        hits = [
            student
            for student in students
            if len(student.name.strip()) >= 2 and student.name.strip().casefold() in folded
        ]
        unique_ids = {student.id for student in hits}
        if len(unique_ids) == 1:
            return hits[0], None
        if len(unique_ids) > 1:
            return None, "文件名或文件夹匹配到多名学生"

    return None, "无法匹配。可用学号文件夹（1/第一页.jpg）、学号文件名（1.jpg）或唯一姓名"


def _identity_from_label(label: str) -> StudentIdentity:
    label = unicodedata.normalize("NFKC", label).strip()
    number_match = NUMBER_LABEL.match(label)
    number = None
    if number_match:
        number = number_match.group(1) or number_match.group(2)
        label = label[number_match.end():].lstrip(" _.-")
    explicit_name = NAME_LABEL.match(label)
    if explicit_name:
        name = label[explicit_name.end():].split("_", 1)[0].strip()
        if 2 <= len(name) <= 120 and any(char.isalpha() for char in name):
            if all(char.isalpha() or char in " ·・'-" for char in name):
                return StudentIdentity(name, number)
    else:
        name = re.split(r"[\s_-]", label, maxsplit=1)[0]
        if (
            2 <= len(name) <= 5
            and re.fullmatch(r"[\u3400-\u9fff]+", name)
            and (name[0] in COMMON_SURNAMES or name.startswith(("欧阳", "司马", "上官", "诸葛", "司徒", "慕容")))
            and not name.endswith(NON_NAME_ENDINGS)
        ):
            return StudentIdentity(name, number)
    if number_match and (number_match.group(1) or not label
                         or re.fullmatch(r"第?[0-9一二三四五六七八九十]+页", label)):
        return StudentIdentity(number=number)
    return StudentIdentity()


def _identity_from_path(relative_path: str) -> tuple[StudentIdentity, str | None]:
    parts = path_parts(relative_path)
    if not parts:
        return StudentIdentity(), None
    filename = Path(parts[-1]).stem
    file_identity = _identity_from_label(filename)
    for parent in reversed(parts[:-1]):
        if _is_generic_folder(parent):
            continue
        folder_identity = _identity_from_label(parent)
        if not (folder_identity.name or folder_identity.number):
            continue
        if folder_identity.name and file_identity.name and folder_identity.name.casefold() != file_identity.name.casefold():
            return StudentIdentity(), "文件夹与文件名中的姓名不一致"
        # A number-only filename inside an identified folder can be a page number.
        file_number = file_identity.number if file_identity.name or filename.startswith("学号") else None
        if folder_identity.number and file_number and folder_identity.number.casefold() != file_number.casefold():
            return StudentIdentity(), "文件夹与文件名中的学号不一致"
        return StudentIdentity(folder_identity.name or file_identity.name, folder_identity.number or file_number), None
    return file_identity, None


def _resolve_import_identity(
    identity: StudentIdentity,
    roster: list[RosterStudent],
) -> tuple[RosterStudent | None, str | None]:
    number = (identity.number or "").casefold()
    number_hits = [student for student in roster if number and number == (student.student_number or "").casefold()]
    name_hits = [
        student for student in roster
        if identity.name and identity.name.casefold() == student.name.strip().casefold()
    ]
    if len(number_hits) > 1:
        return None, f"学号 {identity.number} 对应多名学生"
    if number_hits:
        student = number_hits[0]
        placeholder = student.name == f"学号 {student.student_number}"
        if identity.name and student not in name_hits and (not placeholder or name_hits):
            return None, f"学号 {identity.number} 与姓名 {identity.name} 不一致"
        return student, None
    if len(name_hits) > 1:
        return None, f"班级内有多名学生叫 {identity.name}，请提供学号"
    if name_hits:
        student = name_hits[0]
        if number and student.student_number and number != student.student_number.casefold():
            return None, f"姓名 {identity.name} 已登记其他学号，请核对答卷"
        return student, None
    return None, None


def _group_work_files(
    files: list[IncomingFile],
    roster: list[RosterStudent],
) -> tuple[dict[str, list[IncomingFile]], list[Student], list[dict[str, str]]]:
    identities = [_identity_from_path(item.relative_path) for item in files]
    names_by_number: dict[str, set[str]] = defaultdict(set)
    for identity, error in identities:
        if not error and identity.number and identity.name:
            names_by_number[identity.number.casefold()].add(identity.name.casefold())

    # Resolve complete identities first, then restore the original attachment order.
    resolved: dict[int, str] = {}
    errors: dict[int, str] = {}
    created: list[Student] = []
    order = sorted(
        range(len(files)),
        key=lambda index: not (identities[index][0].name and identities[index][0].number),
    )
    for index in order:
        identity, reason = identities[index]
        matched = None
        if not reason and identity.number and len(names_by_number[identity.number.casefold()]) > 1:
            reason = f"本次文件中的学号 {identity.number} 对应多个姓名"
        if not reason and (identity.name or identity.number):
            matched, reason = _resolve_import_identity(identity, roster)
            if not matched and not reason:
                name = identity.name or f"学号 {identity.number}"
                student = Student(id=uuid.uuid4(), name=name, student_number=identity.number, status="active")
                created.append(student)
                matched = RosterStudent(str(student.id), name, identity.number)
                roster.append(matched)
        elif not reason:
            matched, reason = match_work_file(files[index].relative_path, roster)
        if matched:
            resolved[index] = matched.id
        else:
            errors[index] = reason or "无法识别学生，请使用姓名、学号或学号_姓名命名"

    grouped: dict[str, list[IncomingFile]] = defaultdict(list)
    unmatched = []
    for index, item in enumerate(files):
        if index in resolved:
            grouped[resolved[index]].append(item)
        else:
            unmatched.append({"filename": item.relative_path, "reason": errors[index]})
    return grouped, created, unmatched


def should_skip_path(path: str) -> bool:
    normalized = path.replace("\\", "/").lstrip("./")
    lower = normalized.lower()
    if lower.startswith("__macosx/") or "/__macosx/" in f"/{lower}":
        return True
    name = Path(normalized).name
    if not name or name.startswith(".") or name.lower() in SKIP_NAMES:
        return True
    return Path(name).suffix.lower() not in ALLOWED_EXTENSIONS


def collect_zip_files(archive_bytes: bytes) -> list[IncomingFile]:
    try:
        archive = zipfile.ZipFile(io.BytesIO(archive_bytes))
    except zipfile.BadZipFile as error:
        raise ValueError("上传的压缩包无法打开，请使用 zip 文件") from error

    try:
        files: list[IncomingFile] = []
        for info in archive.infolist():
            if info.is_dir() or should_skip_path(info.filename):
                continue
            if info.file_size > MAX_FILE_BYTES:
                raise ValueError(f"文件过大：{Path(info.filename).name}")
            content = archive.read(info)
            relative = info.filename.replace("\\", "/").lstrip("./")
            files.append(
                IncomingFile(
                    original_name=Path(relative).name,
                    content=content,
                    relative_path=relative,
                )
            )
        return files
    finally:
        archive.close()


def mime_type_for(filename: str) -> str:
    return MIME_BY_SUFFIX.get(Path(filename).suffix.lower(), "application/octet-stream")


def normalize_official_questions(questions: list[dict]) -> list[dict]:
    if not questions:
        raise ValueError("题目列表不能为空")
    cleaned: list[dict] = []
    seen: set[int] = set()
    for raw in questions:
        if not isinstance(raw, dict):
            raise ValueError("题目数据必须是对象")
        missing = [key for key in OFFICIAL_QUESTION_REQUIRED if raw.get(key) in (None, "")]
        if missing:
            raise ValueError(f"题目缺少字段：{', '.join(missing)}")
        question_type = str(raw["question_type"]).strip()
        if question_type not in OFFICIAL_QUESTION_TYPES:
            raise ValueError(f"不支持的题型：{question_type}")
        try:
            position = int(raw["position"])
            max_score = float(raw["max_score"])
            confidence = float(raw.get("confidence", 1))
        except (TypeError, ValueError) as error:
            raise ValueError("题目序号、分值或置信度格式不正确") from error
        if position < 1:
            raise ValueError("题目序号必须从 1 开始")
        if position in seen:
            raise ValueError(f"题目序号重复：{position}")
        if max_score <= 0:
            raise ValueError("题目分值必须大于 0")
        if not 0 <= confidence <= 1:
            raise ValueError("题目置信度必须在 0 到 1 之间")
        source = str(raw.get("source") or "extracted").strip()
        if source not in OFFICIAL_QUESTION_SOURCES:
            raise ValueError(f"不支持的题目来源：{source}")
        knowledge_points = raw.get("knowledge_points") or []
        if not isinstance(knowledge_points, list):
            raise ValueError("knowledge_points 必须是数组")
        seen.add(position)
        cleaned.append(
            {
                "position": position,
                "question_type": question_type,
                "max_score": max_score,
                "knowledge_points": [str(item).strip() for item in knowledge_points if str(item).strip()],
                "stem": str(raw["stem"]).strip(),
                "standard_answer": str(raw["standard_answer"]).strip(),
                "rubric": str(raw["rubric"]).strip(),
                "source": source,
                "confidence": confidence,
            }
        )
    cleaned.sort(key=lambda item: item["position"])
    for index, item in enumerate(cleaned, start=1):
        if item["position"] != index:
            raise ValueError("题目序号必须从 1 连续编号")
    return cleaned


def import_ungraded_assignment(
    session: Session,
    *,
    title: str,
    class_id: UUID | None,
    files: list[IncomingFile],
    questions: list[dict] | None = None,
    folder_id: UUID | None = None,
) -> dict:
    cleaned_title = title.strip()
    if not cleaned_title:
        raise ValueError("请填写作业标题")
    if len(cleaned_title) > 240:
        raise ValueError("作业标题过长")
    if not files:
        raise ValueError("请上传学生作业文件或 zip 压缩包")
    if len(files) > MAX_FILES:
        raise ValueError(f"一次最多导入 {MAX_FILES} 个文件")
    total = sum(len(item.content) for item in files)
    if total > MAX_TOTAL_BYTES:
        raise ValueError("上传文件总体积过大")
    for item in files:
        if len(item.content) > MAX_FILE_BYTES:
            raise ValueError(f"文件过大：{item.original_name}")
        if Path(item.relative_path).suffix.lower() not in ALLOWED_EXTENSIONS:
            raise ValueError(f"不支持的文件类型：{item.relative_path}")

    teacher = session.scalar(select(Teacher).where(Teacher.name == "本机教师"))
    if teacher is None:
        raise ValueError("未找到本机教师")

    classroom = _resolve_class(session, teacher.id, class_id)
    folder = _resolve_folder(session, teacher.id, folder_id)
    students = list(
        session.scalars(
            select(Student)
            .join(Enrollment, Enrollment.student_id == Student.id)
            .where(
                Enrollment.class_id == classroom.id,
                Enrollment.left_at.is_(None),
                Student.status == "active",
            )
        ).unique()
    )
    roster = [
        RosterStudent(
            id=str(student.id),
            name=student.name,
            student_number=unicodedata.normalize("NFKC", student.student_number).strip() if student.student_number else None,
        )
        for student in students
    ]
    spec_files = [item for item in files if is_spec_file(item.relative_path)]
    if not questions and not spec_files:
        raise ValueError("未检测到题目或标准答案文件。请使用题目、试卷、标准答案或参考答案作为文件名")
    work_files = [item for item in files if item not in spec_files]
    grouped, created_students, unmatched = _group_work_files(work_files, roster)
    if not grouped:
        message = unmatched[0]["reason"] if unmatched else "作业中没有学生答卷"
        raise ValueError(message)

    now = datetime.now(timezone.utc)
    session.add_all(created_students)
    session.flush()
    for student in created_students:
        session.add(Enrollment(student_id=student.id, class_id=classroom.id, joined_at=now))
        session.add(
            AuditLog(
                actor_type="teacher",
                actor_id=teacher.id,
                action="create_student",
                entity_type="student",
                entity_id=student.id,
                after_data={"name": student.name, "class_name": classroom.name, "source": "assignment_import"},
            )
        )
    students.extend(created_students)

    assignment = Assignment(
        class_id=classroom.id,
        folder_id=None if folder is None else folder.id,
        title=cleaned_title,
        status="draft",
        published_at=now,
        created_by=teacher.id,
    )
    session.add(assignment)
    session.flush()

    spec_attachments = [_store_file(assignment.id, None, item) for item in spec_files]
    question_ids: list[UUID] = []
    if questions:
        official = normalize_official_questions(questions)
        spec_attachments.append(
            _store_official_questions_json(
                assignment.id,
                {
                    "title": cleaned_title,
                    "total_score": sum(item["max_score"] for item in official),
                    "questions": official,
                },
            )
        )
        for spec in official:
            question = Question(
                question_type=spec["question_type"],
                stem=spec["stem"],
                standard_answer={"markdown": spec["standard_answer"]},
                source=spec["source"],
                created_by=teacher.id,
            )
            session.add(question)
            session.flush()
            question_ids.append(question.id)
            session.add(
                AssignmentItem(
                    assignment_id=assignment.id,
                    question_id=question.id,
                    position=spec["position"],
                    max_score=spec["max_score"],
                    question_snapshot={**spec, "spec_attachments": spec_attachments},
                )
            )
    else:
        question = Question(
            question_type="subjective",
            stem=cleaned_title,
            standard_answer=None,
            created_by=teacher.id,
        )
        session.add(question)
        session.flush()
        question_ids.append(question.id)
        session.add(
            AssignmentItem(
                assignment_id=assignment.id,
                question_id=question.id,
                position=1,
                max_score=100,
                question_snapshot={
                    "question_type": "subjective",
                    "stem": cleaned_title,
                    "spec_attachments": spec_attachments,
                },
            )
        )

    assignment.materials = {"originals": spec_attachments}
    imported = 0
    for student in students:
        items = grouped.get(str(student.id), [])
        if not items:
            continue
        submission = Submission(
            assignment_id=assignment.id,
            student_id=student.id,
            attempt_number=1,
            status="submitted",
            started_at=now,
            submitted_at=now,
        )
        session.add(submission)
        session.flush()
        attachments = [_store_file(assignment.id, student.id, item) for item in items]
        submission.materials = {"originals": attachments}
        for question_id in question_ids:
            session.add(
                AnswerAttempt(
                    submission_id=submission.id,
                    question_id=question_id,
                    student_id=student.id,
                    attempt_number=1,
                    answer_payload={
                        "text": None,
                        "selected_options": [],
                        "attachments": attachments,
                    },
                    is_correct=None,
                    objective_score=None,
                    answered_at=now,
                    source="import",
                )
            )
        imported += 1

    session.add(
        AuditLog(
            actor_type="teacher",
            actor_id=teacher.id,
            action="import_ungraded_assignment",
            entity_type="assignment",
            entity_id=assignment.id,
            after_data={
                "title": cleaned_title,
                "class_id": str(classroom.id),
                "folder_id": None if folder is None else str(folder.id),
                "imported_students": imported,
                "created_students": len(created_students),
                "unmatched": unmatched,
            },
        )
    )
    session.commit()
    return {
        "assignment_id": str(assignment.id),
        "title": assignment.title,
        "class_id": str(classroom.id),
        "class_name": classroom.name,
        "folder_id": None if folder is None else str(folder.id),
        "folder_name": None if folder is None else folder.name,
        "imported_students": imported,
        "created_students": len(created_students),
        "unmatched": unmatched,
    }


def _resolve_folder(session: Session, teacher_id: UUID, folder_id: UUID | None) -> AssignmentFolder | None:
    if folder_id is None:
        return None
    folder = session.get(AssignmentFolder, folder_id)
    if folder is None or folder.teacher_id != teacher_id:
        raise ValueError("文件夹不存在")
    return folder


def _resolve_class(session: Session, teacher_id: UUID, class_id: UUID | None) -> ClassRoom:
    query = select(ClassRoom).where(
        ClassRoom.teacher_id == teacher_id, ClassRoom.status == "active"
    ).with_for_update()
    if class_id is not None:
        classroom = session.scalar(query.where(ClassRoom.id == class_id))
        if classroom is None:
            raise ValueError("班级不存在")
        return classroom
    classrooms = list(session.scalars(query.limit(2)))
    if len(classrooms) == 1:
        return classrooms[0]
    raise ValueError("请选择班级")


def _store_official_questions_json(assignment_id: UUID, payload: dict) -> dict:
    content = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    return _store_file(
        assignment_id,
        None,
        IncomingFile(
            original_name="questions.json",
            content=content,
            relative_path="questions.json",
        ),
    )


def _store_file(assignment_id: UUID, student_id: UUID | None, item: IncomingFile) -> dict:
    folder = UPLOADS_DIR / "assignments" / str(assignment_id)
    if student_id is not None:
        folder = folder / str(student_id)
    else:
        folder = folder / "spec"
    folder.mkdir(parents=True, exist_ok=True)
    suffix = Path(item.original_name).suffix.lower()
    stored_name = f"{uuid.uuid4().hex}{suffix}"
    (folder / stored_name).write_bytes(item.content)
    relative = folder.relative_to(UPLOADS_DIR).as_posix()
    return {
        "storage_key": f"/uploads/{relative}/{stored_name}",
        "original_name": Path(item.original_name).name,
        "mime_type": mime_type_for(item.original_name),
        "size_bytes": len(item.content),
    }
