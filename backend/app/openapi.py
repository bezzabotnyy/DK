"""Печатает схему OpenAPI в stdout: python -m app.openapi > ../frontend/openapi.json"""

import json
import sys

from app.main import create_app


def main() -> None:
    schema = create_app().openapi()
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    sys.stdout.write(json.dumps(schema, ensure_ascii=False, indent=2))
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
