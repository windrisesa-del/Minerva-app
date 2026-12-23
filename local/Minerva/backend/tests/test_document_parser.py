from __future__ import annotations

import io
import shutil
import uuid
from copy import deepcopy

import fitz
import pytest
from docx import Document
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from sqlalchemy import select, text

from app.assignment_import import UPLOADS_DIR
from app.db import SessionLocal
from app.document_parser import parse_uploaded_document
from app.main import app
from app.models import AnswerAttempt, ClassRoom, Enrollment, Student, Submission, Teacher


def _write(name: str, content: bytes) -> str:
    folder = UPLOADS_DIR / "adapter-test" / uuid.uuid4().hex
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(content)
    return f"/uploads/{folder.relative_to(UPLOADS_DIR).as_posix()}/{name}"


def _png() -> bytes:
    output = io.BytesIO()
    image = Image.new("RGB", (240, 120), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((20, 25, 220, 95), outline="black", width=3)
    draw.line((20, 60, 220, 60), fill="black", width=2)
    image.save(output, format="PNG")
    return output.getvalue()


def test_document_parse_txt_docx_native_pdf_scan_and_image() -> None:
    txt = parse_uploaded_document(_write("paper.txt", b"Q1: solve $x^2 = 4$\nAnswer: x=2"))
    assert txt["pages"][0]["blocks"][0]["type"] == "text"
    assert any(block["type"] == "formula" for block in txt["pages"][0]["blocks"])
    assert txt["source"]["sha256"]

    docx_buffer = io.BytesIO()
    document = Document()
    document.add_paragraph("Q1: calculate 2 + 2")
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "Answer"
    table.cell(0, 1).text = "4"
    document.save(docx_buffer)
    docx = parse_uploaded_document(_write("paper.docx", docx_buffer.getvalue()))
    assert {block["type"] for block in docx["pages"][0]["blocks"]} == {"text", "table"}

    native_buffer = io.BytesIO()
    native = fitz.open()
    page = native.new_page()
    page.insert_text((72, 72), "Q1: Solve x^2 = 4")
    native_buffer.write(native.tobytes())
    native.close()
    parsed_pdf = parse_uploaded_document(_write("paper.pdf", native_buffer.getvalue()))
    assert any(block["type"] == "text" for block in parsed_pdf["pages"][0]["blocks"])

    scan = fitz.open()
    page = scan.new_page(width=240, height=120)
    page.insert_image(page.rect, stream=_png())
    scan_path = _write("scan.pdf", scan.tobytes())
    scan.close()
    parsed_scan = parse_uploaded_document(scan_path)
    assert parsed_scan["assets"]
    assert any("scanned-page asset" in warning for warning in parsed_scan["warnings"])

    parsed_image = parse_uploaded_document(_write("circuit.png", _png()))
    image_block = parsed_image["pages"][0]["blocks"][0]
    assert image_block["type"] == "image"
    assert image_block["asset_id"] in parsed_image["assets"]


@pytest.mark.parametrize("legacy_draft", [False, True])
def test_normalized_assessment_persists_as_ungraded_and_rebuilds_questions(legacy_draft: bool) -> None:
    with TestClient(app) as client:
        with SessionLocal.begin() as session:
            teacher_id = session.scalar(select(Teacher.id).where(Teacher.name == "本机教师"))
            classroom = ClassRoom(teacher_id=teacher_id, name=f"Adapter 测试 {uuid.uuid4().hex}")
            first = Student(name="测试学生甲", student_number="1")
            second = Student(name="测试学生乙", student_number="2")
            session.add_all([classroom, first, second])
            session.flush()
            class_id = str(classroom.id)
            student_ids = [str(first.id), str(second.id)]
            session.add_all([
                Enrollment(class_id=classroom.id, student_id=first.id),
                Enrollment(class_id=classroom.id, student_id=second.id),
            ])
        title = "Adapter E2E 测试"
        assignment_ids = []

        def records(resource: str, **params):
            result = client.get("/api/minerva/read", params={"resource": resource, **params})
            assert result.status_code == 200, result.text
            return result.json()["records"]

        try:
            imported = client.post(
                "/api/assignments/import",
                data={"title": title, "class_id": class_id},
                files=[
                    ("files", ("题目.txt", b"Q1: 2+2=?", "text/plain")),
                    ("files", ("1.txt", b"4", "text/plain")),
                    ("files", ("2.png", _png(), "image/png")),
                    ("files", ("扫描件.png", _png(), "image/png")),
                ],
            )
            assert imported.status_code == 200, imported.text
            body = imported.json()
            assignment_id = body["assignment_id"]
            assignment_ids.append(assignment_id)
            assert client.get(f"/api/assignments/{assignment_id}").json()["assignment"]["status"] == "draft"
            assert "adapter_sources" not in body
            public_files = records("assignments", id=assignment_id)[0]["materials"]["originals"]
            assert [file["original_name"] for file in public_files] == ["题目.txt"]
            expected_sources = [{**file, "role": "assessment_material"} for file in public_files]
            for submission in records("submissions", assignment_id=assignment_id):
                materials = submission["materials"]
                assert "normalized" not in materials
                expected_sources.extend(
                    {**file, "role": "student_submission", "student_id": submission["student_id"]}
                    for file in materials["originals"]
                )
            if legacy_draft:
                with SessionLocal.begin() as session:
                    session.execute(text("UPDATE assignments SET materials = NULL WHERE id = CAST(:id AS uuid)"), {"id": assignment_id})
                    session.execute(text("UPDATE submissions SET materials = NULL WHERE assignment_id = CAST(:id AS uuid)"), {"id": assignment_id})
                assert records("assignments", id=assignment_id)[0]["materials"] is None
            input_response = client.get(f"/api/assignments/{assignment_id}/adapter-input")
            assert input_response.status_code == 200, input_response.text
            adapter_input = input_response.json()
            assert adapter_input["assignment_id"] == assignment_id
            assert adapter_input["title"] == title
            assert adapter_input["unmatched"] == body["unmatched"]
            assert [file["filename"] for file in adapter_input["unmatched"]] == ["扫描件.png"]
            assert {file["storage_key"]: file for file in adapter_input["sources"]} == {
                file["storage_key"]: file for file in expected_sources
            }
            source = next(item for item in adapter_input["sources"] if item["role"] == "assessment_material")
            answer_sources = {
                item["student_id"]: item for item in adapter_input["sources"] if item["role"] == "student_submission"
            }
            student_source = answer_sources[student_ids[0]]
            other_source = answer_sources[student_ids[1]]
            assert student_source["original_name"] == "1.txt"
            assert other_source["original_name"] == "2.png"
            normalized = client.post("/api/document/parse", json={"path": source["storage_key"]})
            assert normalized.status_code == 200, normalized.text
            block = normalized.json()["pages"][0]["blocks"][0]
            assessment = {
                "schema_version": "minerva-assessment/0.1",
                "status": "ungraded",
                "metadata": {"title": "Adapter E2E 测试_请忽略", "subject": "数学", "total_score": 10},
                "questions": [{
                    "question_id": "Q1",
                    "position": 1,
                    "question_type": "objective",
                    "content": [{"type": "text", "text": "2+2=?"}],
                    "reference_solution": {"answer": "4", "reasoning": ["整数加法"], "max_score": 10, "scoring_criteria": [{"score": 10, "requirement": "答案为 4"}], "partial_credit": []},
                    "analysis": {"subject": "数学", "knowledge_domain": "代数", "question_type": "基础计算", "main_concepts": ["整数加法"], "expected_path": ["直接计算"], "dependencies": [], "difficulty": "easy", "required_abilities": ["计算"]},
                    "source_references": [{"path": source["storage_key"], "page": 1, "block_ids": [block["id"]]}],
                }],
                "assets": {},
                "student_submissions": [{
                    "student_id": student_source["student_id"],
                    "normalized_documents": [student_source["storage_key"]],
                    "assets": {},
                    "answers": [{
                        "question_id": "Q1",
                        "status": "answered",
                        "content": [{"type": "text", "text": "4"}],
                        "selected_options": [],
                        "source_references": [{"path": student_source["storage_key"], "page": 1, "block_ids": ["p1_b1"]}],
                    }],
                    "uncertainties": [],
                }],
                "normalized_documents": [source["storage_key"]],
                "uncertainties": [],
            }
            other_parsed = client.post("/api/document/parse", json={"path": other_source["storage_key"]}).json()
            image_refs = other_parsed["assets"]
            image_id = next(iter(image_refs))
            assessment["student_submissions"].append({
                "student_id": student_ids[1],
                "normalized_documents": [other_source["storage_key"]],
                "assets": image_refs,
                "answers": [{
                    "question_id": "Q1",
                    "status": "answered",
                    "content": [{"type": "text", "text": "5"}, {"type": "image", "asset_id": image_id}],
                    "selected_options": [],
                }],
                "uncertainties": [],
            })
            cross_student = deepcopy(assessment)
            cross_student["normalized_documents"] = [other_source["storage_key"]]
            assert client.post(f"/api/assignments/{assignment_id}/assessment", json=cross_student).status_code == 400
            cross_student = deepcopy(assessment)
            cross_student["student_submissions"][0]["normalized_documents"] = [other_source["storage_key"]]
            assert client.post(f"/api/assignments/{assignment_id}/assessment", json=cross_student).status_code == 400
            cross_assignment = deepcopy(assessment)
            cross_assignment["normalized_documents"] = [
                "/uploads/assignments/00000000-0000-4000-8000-000000000000/spec/other.txt"
            ]
            rejected = client.post(f"/api/assignments/{assignment_id}/assessment", json=cross_assignment)
            assert rejected.status_code == 400
            assert "不属于当前作业" in rejected.json()["detail"]
            saved = client.post(f"/api/assignments/{assignment_id}/assessment", json=assessment)
            assert saved.status_code == 200, saved.text
            assert saved.json()["status"] == "ungraded"
            assert client.get(f"/api/assignments/{assignment_id}/adapter-input").status_code == 409
            public = records("assignments", id=assignment_id)[0]["materials"]
            assert public["originals"][0]["storage_key"] == source["storage_key"]
            assert public["normalized"]["storage_key"] == saved.json()["assessment_path"]
            assert public["normalized"]["storage_key"].endswith("/spec/questions.adapter.json")
            questions_document = client.get(public["normalized"]["storage_key"]).json()
            assert questions_document["assignment_id"] == assignment_id
            assert "student_submissions" not in questions_document
            assert questions_document["questions"][0]["reference_solution"]["answer"] == "4"

            roster = {row["student_id"]: row for row in records("submissions", assignment_id=assignment_id)}
            assert set(roster) == set(student_ids)
            for student_id, answer_text in zip(student_ids, ("4", "5")):
                submission = roster[student_id]
                materials = submission["materials"]
                assert materials["originals"][0]["storage_key"] == answer_sources[student_id]["storage_key"]
                normalized_path = materials["normalized"]["storage_key"]
                assert f"/{student_id}/submissions/{submission['id']}/" in normalized_path
                student_document = client.get(normalized_path).json()
                assert student_document["assignment_id"] == assignment_id
                assert student_document["student_id"] == student_id
                assert student_document["submission_id"] == submission["id"]
                assert student_document["answers"][0]["content"][0]["text"] == answer_text
                assert "questions" not in student_document
                assert "student_submissions" not in student_document
                if student_id == student_ids[1]:
                    asset = student_document["assets"][image_id]
                    assert client.get(asset["storage_key"]).content == _png()

            duplicate = client.post(
                "/api/assignments/import",
                data={"title": assessment["metadata"]["title"], "class_id": class_id},
                files=[("files", ("题目.txt", b"another exam", "text/plain")), ("files", ("1.txt", b"8", "text/plain"))],
            )
            assert duplicate.status_code == 200, duplicate.text
            assignment_ids.append(duplicate.json()["assignment_id"])
            student_history = records("submissions", student_id=student_ids[0])
            assert {row["assignment_id"] for row in student_history} == set(assignment_ids)
            assert all(row["student_id"] == student_ids[0] for row in student_history)
            detail = client.get(f"/api/assignments/{assignment_id}").json()
            assert detail["assignment"]["item_count"] == 1
            assert detail["assignment"]["max_score"] == 10
            items = client.get(
                "/api/minerva/read",
                params={"resource": "assignment_items", "assignment_id": assignment_id},
            ).json()["records"]
            assert items[0]["question_snapshot"]["knowledge_points"] == ["整数加法"]
            question_id = client.get(
                "/api/minerva/read",
                params={"resource": "questions", "assignment_id": assignment_id},
            ).json()["records"][0]["id"]
            answers = client.get(
                "/api/minerva/read",
                params={
                    "resource": "answer_attempts",
                    "assignment_id": assignment_id,
                    "student_id": student_source["student_id"],
                    "question_id": question_id,
                },
            ).json()["records"]
            assert answers[0]["answer_payload"]["text"] == "4"
            assert answers[0]["answer_payload"]["attachments"] == []
            assert items[0]["question_snapshot"]["spec_attachments"] == [public["normalized"]]
            other_answers = records("answer_attempts", assignment_id=assignment_id, student_id=student_ids[1], question_id=question_id)
            assert other_answers[0]["answer_payload"]["attachments"][0]["asset_id"] == image_id

            def grade(student_id, submission_id, score):
                graded = client.post("/api/minerva/write", json={
                    "kind": "grading", "assignment_id": assignment_id,
                    "student_id": student_id, "submission_id": submission_id,
                    "items": [{"question_id": question_id, "score": score, "feedback": "测试评分",
                               "is_correct": score == 10, "error_type": "none" if score else "conceptual_error",
                               "knowledge_results": [{"knowledge_id": "整数加法", "result": "correct" if score else "incorrect"}],
                               "rubric_items": [{"requirement": "答案为 4", "score": score, "max_score": 10, "hit": score == 10}]}],
                })
                assert graded.status_code == 200, graded.text
                results = records("grading_results", assignment_id=assignment_id, student_id=student_id)
                assert results[0]["score"] == score
                assert results[0]["submission_id"] == submission_id

            for student_id, score in zip(student_ids, (10, 0)):
                grade(student_id, roster[student_id]["id"], score)

            first_id = student_ids[0]
            old_version = roster[first_id]["id"]
            with SessionLocal.begin() as session:
                resubmitted = Submission(
                    assignment_id=uuid.UUID(assignment_id), student_id=uuid.UUID(first_id),
                    status="submitted", attempt_number=2,
                )
                session.add(resubmitted)
                session.flush()
                new_version = str(resubmitted.id)
                session.add(AnswerAttempt(
                    submission_id=resubmitted.id, student_id=resubmitted.student_id,
                    question_id=uuid.UUID(question_id), attempt_number=1,
                    answer_payload={"text": "新版本", "content": [], "status": "answered"}, source="adapter",
                ))
            processing = {"kind": "processing", "assignment_id": assignment_id, "student_id": first_id, "status": "grading"}
            evaluation = {
                "kind": "student_observation", "assignment_id": assignment_id, "student_id": first_id,
                "operations": [], "evaluation_complete": True,
                "report_significance": {"include_in_teacher_report": False, "level": "none"},
            }
            for payload in (processing, evaluation):
                stale = client.post("/api/minerva/write", json={**payload, "submission_id": old_version})
                assert stale.status_code == 400
                assert "submission_id" in stale.json()["detail"]
            assert client.get(f"/api/assignments/{assignment_id}/evaluation/{first_id}").json()["completed"] is False
            current_answers = records("answer_attempts", assignment_id=assignment_id, student_id=first_id)
            assert len(current_answers) == 1 and current_answers[0]["submission_id"] == new_version
            assert current_answers[0]["answer_payload"]["text"] == "新版本"
            specific_answers = records("answer_attempts", assignment_id=assignment_id, student_id=first_id, submission_id=old_version)
            assert specific_answers[0]["answer_payload"]["text"] == "4"
            current_status = client.post("/api/minerva/write", json={**processing, "submission_id": new_version})
            assert current_status.status_code == 200 and current_status.json()["submission_id"] == new_version
            grade(first_id, new_version, 10)
            finalized = client.post("/api/minerva/write", json={"kind": "grading", "assignment_id": assignment_id, "finalize": True})
            assert finalized.status_code == 200, finalized.text
            for student_id, version_id in ((first_id, new_version), (student_ids[1], roster[student_ids[1]]["id"])):
                evaluated = client.post("/api/minerva/write", json={
                    **evaluation, "student_id": student_id, "submission_id": version_id,
                })
                assert evaluated.status_code == 200, evaluated.text
                receipt = client.get(f"/api/assignments/{assignment_id}/evaluation/{student_id}").json()
                assert receipt == {"completed": True, "submission_id": version_id}
            report = client.post(f"/api/assignments/{assignment_id}/summary/prepare", json={})
            assert report.status_code == 200, report.text
            evidence = client.get(f"/api/summary/{report.json()['id']}/input", params={"resource": "evidence", "student_id": first_id}).json()
            assert evidence["records"][0]["submission_id"] == new_version
            assert evidence["records"][0]["answer_payload"]["text"] == "新版本"
            replayed = client.post(f"/api/assignments/{assignment_id}/assessment", json=assessment)
            assert replayed.status_code == 400
            assert "尚未完成预处理" in replayed.json()["detail"]
            guarded_cleanup = client.delete(f"/api/assignments/{assignment_id}?draft_only=true")
            assert guarded_cleanup.status_code == 409
            assert "尚未完成 Adapter 预处理" in guarded_cleanup.json()["detail"]
        finally:
            for imported_id in assignment_ids:
                client.delete(f"/api/assignments/{imported_id}")
            with SessionLocal.begin() as session:
                session.execute(text("DELETE FROM classes WHERE id = CAST(:id AS uuid)"), {"id": class_id})
                for student_id in student_ids:
                    session.execute(text("DELETE FROM students WHERE id = CAST(:id AS uuid)"), {"id": student_id})


def teardown_module() -> None:
    shutil.rmtree(UPLOADS_DIR / "adapter-test", ignore_errors=True)
