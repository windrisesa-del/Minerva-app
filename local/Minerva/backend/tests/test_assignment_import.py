import io
import zipfile

import pytest

from app.assignment_import import (
    IncomingFile,
    RosterStudent,
    _group_work_files,
    collect_zip_files,
    is_spec_file,
    match_work_file,
    normalize_official_questions,
)


ROSTER = [
    RosterStudent(id="a", name="蕾丝员", student_number="1"),
    RosterStudent(id="b", name="雷思源", student_number="2"),
]


def test_is_spec_file_recognizes_shared_material_folders() -> None:
    assert is_spec_file("题目.pdf")
    assert is_spec_file("作业/题目.pdf")
    assert is_spec_file("A组_作业包/题目.pdf")
    assert is_spec_file("A组_作业包/标准答案.pdf")
    assert is_spec_file("A组_作业包(优化)/题目.pdf")
    assert is_spec_file("A组_作业包（第二版）/参考答案.pdf")
    assert not is_spec_file("1.jpg")
    assert not is_spec_file("1/题目.pdf")


def test_collect_zip_keeps_relative_paths() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("提交/1.jpg", b"fake-image")
        archive.writestr("题目.pdf", b"fake-pdf")
        archive.writestr("__MACOSX/._1.jpg", b"skip")
        archive.writestr(".DS_Store", b"skip")
    files = collect_zip_files(buffer.getvalue())
    names = sorted(item.original_name for item in files)
    paths = sorted(item.relative_path for item in files)
    assert names == ["1.jpg", "题目.pdf"]
    assert paths == ["提交/1.jpg", "题目.pdf"]


def test_match_prefers_student_number_folder() -> None:
    matched, reason = match_work_file("1/第一页.jpg", ROSTER)
    assert reason is None
    assert matched is not None and matched.id == "a"

    matched, reason = match_work_file("99/第一页.jpg", ROSTER)
    assert matched is None
    assert reason is not None and "99" in reason

    matched, reason = match_work_file("99/1.jpg", ROSTER)
    assert matched is None
    assert "99" in (reason or "")


def test_match_filename_number_and_unique_name() -> None:
    matched, reason = match_work_file("2_课堂.pdf", ROSTER)
    assert reason is None
    assert matched is not None and matched.id == "b"

    matched, reason = match_work_file("提交/蕾丝员.png", ROSTER)
    assert reason is None
    assert matched is not None and matched.id == "a"

    matched, reason = match_work_file("page.jpg", ROSTER)
    assert matched is None


def test_match_rejects_conflicting_number_and_name() -> None:
    matched, reason = match_work_file("1_雷思源.pdf", ROSTER)
    assert matched is None
    assert reason is not None and "指向不同学生" in reason

    matched, reason = match_work_file("99_雷思源.pdf", ROSTER)
    assert reason is None
    assert matched is not None and matched.id == "b"


def test_normalize_official_questions_accepts_locked_format() -> None:
    questions = normalize_official_questions(
        [
            {
                "position": 2,
                "question_type": "subjective",
                "max_score": 26,
                "knowledge_points": ["等差数列"],
                "stem": "求通项",
                "standard_answer": "$a_n=2n+1$",
                "rubric": "满分 26 分。",
                "source": "extracted",
                "confidence": 1,
            },
            {
                "position": 1,
                "question_type": "objective",
                "max_score": 6,
                "knowledge_points": ["集合"],
                "stem": "求交集",
                "standard_answer": "A",
                "rubric": "选 A 得 6 分。",
                "source": "extracted",
                "confidence": 0.9,
            },
        ]
    )
    assert [item["position"] for item in questions] == [1, 2]
    assert questions[0]["question_type"] == "objective"
    assert questions[1]["max_score"] == 26


def test_normalize_official_questions_rejects_bad_type_and_gaps() -> None:
    with pytest.raises(ValueError, match="不支持的题型"):
        normalize_official_questions(
            [
                {
                    "position": 1,
                    "question_type": "single_choice",
                    "max_score": 6,
                    "stem": "题干",
                    "standard_answer": "A",
                    "rubric": "选 A 得分",
                }
            ]
        )
    with pytest.raises(ValueError, match="连续编号"):
        normalize_official_questions(
            [
                {
                    "position": 1,
                    "question_type": "objective",
                    "max_score": 6,
                    "stem": "题干",
                    "standard_answer": "A",
                    "rubric": "选 A 得分",
                },
                {
                    "position": 3,
                    "question_type": "objective",
                    "max_score": 6,
                    "stem": "题干",
                    "standard_answer": "B",
                    "rubric": "选 B 得分",
                },
            ]
        )


def test_import_creates_one_student_for_multiple_pages_and_reuses_existing_matches() -> None:
    filenames = [
        "提交/张小明/001.jpg",
        "0037.jpg",
        "作业/0037_张小明/第二页.jpg",
        "提交/李小红.pdf",
        "姓名_Ada Lovelace.pdf",
        "学号_A002.pdf",
        "2_课堂.pdf",
        "扫描件.jpg",
        "20261201_高等数学作业.pdf",
    ]
    roster = list(ROSTER)
    grouped, created, unmatched = _group_work_files([IncomingFile(name, b"work") for name in filenames], roster)
    assert {(student.name, student.student_number) for student in created} == {
        ("张小明", "0037"), ("李小红", None), ("Ada Lovelace", None), ("学号 A002", "A002"),
    }
    student = next(student for student in created if student.student_number == "0037")
    assert [item.relative_path for item in grouped[str(student.id)]] == filenames[:3]
    assert grouped["b"][0].relative_path == "2_课堂.pdf"
    assert [item["filename"] for item in unmatched] == filenames[-2:]

    repeated, created_again, _ = _group_work_files([IncomingFile(filenames[2], b"work")], roster)
    assert list(repeated) == [str(student.id)]
    assert created_again == []


def test_import_keeps_conflicting_files_unmatched() -> None:
    filenames = ["1_雷思源.pdf", "99_李小兰.pdf", "99_王小红.pdf", "李小兰/张小明.pdf"]
    grouped, created, unmatched = _group_work_files([IncomingFile(name, b"work") for name in filenames], list(ROSTER))
    assert grouped == {}
    assert created == []
    assert [item["filename"] for item in unmatched] == filenames
    assert "不一致" in unmatched[0]["reason"]
    assert "多个姓名" in unmatched[1]["reason"]


def test_import_keeps_distinct_full_names_and_respects_student_folders() -> None:
    roster = [RosterStudent("a", "张三", "1"), RosterStudent("b", "张兰", "2")]
    files = [IncomingFile("张三丰.pdf", b"work"), IncomingFile("张兰/1.jpg", b"page one")]
    grouped, created, unmatched = _group_work_files(files, roster)
    assert len(created) == 1
    assert created[0].name == "张三丰"
    assert grouped["b"] == files[1:]
    assert unmatched == []
