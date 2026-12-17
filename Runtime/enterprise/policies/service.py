from typing import Any


class PolicyService:
    def __init__(self, repository: Any) -> None:
        self.repository = repository

    def list(self, user: dict) -> dict:
        return {"policies": self.repository.policies_for_user(user["id"])}
