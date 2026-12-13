"""Один новый синтетический сценарий на выделенном QA-стенде после перезапуска."""

import io
import os
import sys
import uuid

import httpx
from PIL import Image
from sqlalchemy.engine import make_url

sys.path.insert(0, "/app")
from app.seed import DEMO_PASSWORD

url = make_url(os.environ["TEST_DATABASE_URL"])
assert url.host == "db" and url.database == "dkqa_test"


def main():
    with httpx.Client(base_url="http://frontend/api", timeout=15) as api:
        auth = api.post("auth/login", json={"email": "manager@dk.local", "password": DEMO_PASSWORD})
        auth.raise_for_status()
        manager = {"Authorization": "Bearer " + auth.json()["access_token"]}
        done = api.get("arm/requests", headers=manager, params={"status": "done"}).json()["items"]
        for item in done:
            card = api.get("arm/requests/" + item["number"], headers=manager).json()
            if card["photos_before"] and card["photos_after"]:
                for photo in [card["photos_before"][0], card["photos_after"][0]]:
                    res = api.get("files/" + photo["id"], headers=manager)
                    res.raise_for_status()
                    Image.open(io.BytesIO(res.content)).verify()
                print("После перезапуска открыты старые изображения До и После для", item["number"])
                break
        else:
            raise AssertionError("Нет проверяемой пары До/После")

        resident = api.post("auth/register", json={"email": f"qa-mail-{uuid.uuid4().hex}@example.test",
            "password": uuid.uuid4().hex, "full_name": "Тест почты", "pd_consent": True})
        resident.raise_for_status()
        categories = api.get("public/categories").json()
        category = next(c["id"] for c in categories if c["code"] == "pothole")
        photo = io.BytesIO()
        Image.new("RGB", (80, 60), "gray").save(photo, format="JPEG")
        result = api.post("requests", headers={"Authorization": "Bearer " + resident.json()["access_token"]},
            data={"category_id": category, "lat": "57.76372", "lon": "40.93452", "address": "ул. Горная",
                  "location_source": "map", "pd_consent": "true", "submission_id": str(uuid.uuid4())},
            files={"photos": ("before.jpg", photo.getvalue(), "image/jpeg")})
        result.raise_for_status()
        number = result.json()["number"]
        route = "arm/requests/" + number
        api.post(route + "/verify", headers=manager).raise_for_status()
        card = api.get(route, headers=manager).json()
        contractor = card["suggestion"]["contractor"]["id"]
        api.post(route + "/assign", headers=manager, json={"contractor_id": contractor}).raise_for_status()
        answer = httpx.get("http://mailpit:8025/api/v1/messages").json()
        matching = sum(number in mail["Subject"] for mail in answer["messages"])
        assert matching >= 1
        print("Номер", number, "назначен; писем с номером в локальном Mailpit:", matching)


if __name__ == "__main__":
    main()
