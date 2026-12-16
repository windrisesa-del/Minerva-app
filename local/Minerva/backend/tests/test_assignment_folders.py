import io
import uuid
import zipfile

from fastapi.testclient import TestClient

from app.main import app


def _import_assignment(client: TestClient, title: str, folder_id: str | None = None) -> dict | None:
    classes = client.get("/api/classes").json()
    classroom = next((item for item in classes if item["student_count"] > 0), None)
    if classroom is None:
        return None
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("A组_作业包/题目.pdf", b"question-sheet")
        archive.writestr("提交/1.jpg", b"ungraded-work")
    data = {"title": title, "class_id": classroom["id"]}
    if folder_id is not None:
        data["folder_id"] = folder_id
    response = client.post(
        "/api/assignments/import",
        data=data,
        files={"archive": ("work.zip", buffer.getvalue(), "application/zip")},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_assignment_folder_crud_move_and_safe_delete() -> None:
    suffix = uuid.uuid4().hex[:8]
    folder_a_name = f"测试单元A-{suffix}"
    folder_b_name = f"测试单元B-{suffix}"
    renamed_a_name = f"测试单元A重命名-{suffix}"
    created_folder_ids: list[str] = []
    created_assignment_id: str | None = None

    with TestClient(app) as client:
        try:
            empty = client.post("/api/assignment-folders", json={"name": "   "})
            assert empty.status_code == 400

            res_a = client.post("/api/assignment-folders", json={"name": folder_a_name})
            assert res_a.status_code == 200, res_a.text
            folder_a = res_a.json()
            created_folder_ids.append(folder_a["id"])

            dup = client.post("/api/assignment-folders", json={"name": folder_a_name.lower()})
            assert dup.status_code == 409

            res_b = client.post("/api/assignment-folders", json={"name": folder_b_name})
            assert res_b.status_code == 200, res_b.text
            folder_b = res_b.json()
            created_folder_ids.append(folder_b["id"])

            # Ordering: newest created first
            folders = client.get("/api/assignment-folders").json()
            ids = [item["id"] for item in folders]
            assert ids.index(folder_b["id"]) < ids.index(folder_a["id"])

            # Rename folder A
            renamed = client.patch(
                f"/api/assignment-folders/{folder_a['id']}",
                json={"name": renamed_a_name},
            )
            assert renamed.status_code == 200, renamed.text
            assert renamed.json()["name"] == renamed_a_name

            # Duplicate rename rejected
            dup_rename = client.patch(
                f"/api/assignment-folders/{folder_a['id']}",
                json={"name": folder_b_name},
            )
            assert dup_rename.status_code == 409

            # Import directly into folder A when an active class with students exists
            imported = _import_assignment(client, f"文件夹导入测试-{suffix}", folder_id=folder_a["id"])
            if imported is not None:
                created_assignment_id = imported["assignment_id"]
                assert imported["folder_id"] == folder_a["id"]
                assert imported["folder_name"] == renamed_a_name

                listing = client.get("/api/assignments").json()
                assert any(item["id"] == folder_a["id"] for item in listing["folders"])
                found = next(item for item in listing["assignments"] if item["id"] == created_assignment_id)
                assert found["folder_id"] == folder_a["id"]
                assert found["folder_name"] == renamed_a_name

                # Move assignment from folder A to folder B
                moved = client.patch(
                    f"/api/assignments/{created_assignment_id}",
                    json={"folder_id": folder_b["id"]},
                )
                assert moved.status_code == 200, moved.text
                assert moved.json()["folder_id"] == folder_b["id"]
                assert moved.json()["folder_name"] == folder_b_name

                # Read via minerva_read with folder filter
                read_folders = client.get("/api/minerva/read", params={"resource": "assignment_folders"})
                assert read_folders.status_code == 200
                assert any(item["id"] == folder_b["id"] for item in read_folders.json()["records"])

                read_in_b = client.get(
                    "/api/minerva/read",
                    params={"resource": "assignments", "folder_id": folder_b["id"]},
                )
                assert read_in_b.status_code == 200
                assert [item["id"] for item in read_in_b.json()["records"]] == [created_assignment_id]

                # Deleting folder B keeps the assignment and sets folder_id to None
                deleted_b = client.delete(f"/api/assignment-folders/{folder_b['id']}")
                assert deleted_b.status_code == 200, deleted_b.text
                assert deleted_b.json()["released_assignments"] == 1
                created_folder_ids.remove(folder_b["id"])

                detail_after_delete = client.get(f"/api/assignments/{created_assignment_id}")
                assert detail_after_delete.status_code == 200
                assert detail_after_delete.json()["assignment"]["folder_id"] is None
                assert detail_after_delete.json()["assignment"]["folder_name"] is None

                # Move into folder A then back to uncategorized explicitly
                assert client.patch(
                    f"/api/assignments/{created_assignment_id}",
                    json={"folder_id": folder_a["id"]},
                ).status_code == 200
                cleared = client.patch(
                    f"/api/assignments/{created_assignment_id}",
                    json={"folder_id": None},
                )
                assert cleared.status_code == 200
                assert cleared.json()["folder_id"] is None
        finally:
            if created_assignment_id is not None:
                client.delete(f"/api/assignments/{created_assignment_id}")
            for folder_id in created_folder_ids:
                client.delete(f"/api/assignment-folders/{folder_id}")


def test_import_assignment_preserves_relative_paths_and_skips_os_junk() -> None:
    suffix = uuid.uuid4().hex[:8]
    created_assignment_id: str | None = None
    with TestClient(app) as client:
        try:
            classes = client.get("/api/classes").json()
            classroom = next((item for item in classes if item["student_count"] > 0), None)
            if classroom is None:
                return
            response = client.post(
                "/api/assignments/import",
                data={
                    "title": f"拖拽文件夹导入测试-{suffix}",
                    "class_id": classroom["id"],
                    "relative_paths": ["题目.pdf", "1/第一页.jpg", "desktop.ini"],
                },
                files=[
                    ("files", ("题目.pdf", b"question-sheet", "application/pdf")),
                    ("files", ("第一页.jpg", b"student-page-1", "image/jpeg")),
                    ("files", ("desktop.ini", b"[.ShellClassInfo]", "text/plain")),
                ],
            )
            assert response.status_code == 200, response.text
            payload = response.json()
            created_assignment_id = payload["assignment_id"]
            assert payload["imported_students"] == 1
            assert payload["unmatched"] == []
        finally:
            if created_assignment_id is not None:
                client.delete(f"/api/assignments/{created_assignment_id}")
