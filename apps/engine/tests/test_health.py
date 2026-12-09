from fastapi.testclient import TestClient

from engine.version import ENGINE_VERSION


def test_health_returns_ok_and_engine_version(client: TestClient) -> None:
    response = client.get("/health")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"status": "ok", "engine_version": ENGINE_VERSION}


def test_unknown_path_returns_404(client: TestClient) -> None:
    assert client.get("/does-not-exist").status_code == 404
