from fastapi.testclient import TestClient
from app import app

def test_fastapi_routes_registered():
    client = TestClient(app)
    res = client.get("/api/projects")
    assert res.status_code == 200
    assert "projects" in res.json()

    paths = set(client.get("/openapi.json").json().get("paths", {}).keys())
    assert "/api/sources/{source_id}/claims" in paths
    assert "/api/sources/{source_id}/claims/extract" in paths
    assert "/api/pipeline/execute" in paths
