"""Contract tests for teacher intervention acknowledgements."""

import importlib
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

current_file = Path(__file__).resolve()

for parent in current_file.parents:
    source_dir = parent / "pipelines" / "src"

    if source_dir.is_dir():
        sys.path.insert(0, str(source_dir))
        break
else:
    raise RuntimeError("PIPELINE_SOURCE_NOT_FOUND")

cli = importlib.import_module("lotuslearn_pipeline.teacher_intervention_cli")


RECORD = {
    "interventionKey": "bfa426ba-74df-438b-8df4-0cf4f3a3bf77",
    "studentKey": "synthetic-student",
    "actionType": "probe_understanding",
    "analysisKey": None,
    "createdAt": "2026-11-29T00:00:00Z",
    "provenance": {"source": "classroom-world"},
}


class FakeCursor:
    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class FakeConnection:
    def __init__(self):
        self.outcomes = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, _exc, _tb):
        self.outcomes.append(
            "rollback" if exc_type else "commit"
        )
        return False

    def cursor(self):
        return FakeCursor()


class TeacherInterventionCliStrictAckRetro07Tests(
    unittest.TestCase
):
    def test_accepts_boolean_result_shapes(self):
        for value in (True, False):
            for result in (
                (RECORD, value),
                (value, RECORD),
                {"intervention": RECORD, "created": value},
            ):
                with self.subTest(value=value):
                    self.assertEqual(
                        cli._normalize_repository_result(result),
                        (RECORD, value),
                    )

    def test_rejects_created_coercion(self):
        for value in (
            None, 0, 1, "true", "false", [], {}
        ):
            for result in (
                (RECORD, value),
                {"intervention": RECORD, "created": value},
            ):
                with self.subTest(value=repr(value)):
                    with self.assertRaisesRegex(
                        RuntimeError,
                        "invalid created flag",
                    ):
                        cli._normalize_repository_result(result)

    def test_rejects_invalid_intervention_object(self):
        for result in (
            ([], True),
            {"intervention": [], "created": True},
            {"created": True},
        ):
            with self.subTest(result=repr(result)):
                with self.assertRaises(RuntimeError):
                    cli._normalize_repository_result(result)

    def run_with_mocked_database(self, repository_result):
        connection = FakeConnection()

        with (
            patch.dict(
                os.environ,
                {"LOTUSLEARN_DATABASE_URL": "synthetic"},
            ),
            patch.object(
                cli,
                "_read_payload",
                return_value=dict(RECORD),
            ),
            patch.object(
                cli.psycopg,
                "connect",
                return_value=connection,
            ),
            patch.object(
                cli,
                "persist_teacher_intervention",
                return_value=repository_result,
            ),
            patch.object(cli, "_emit") as output,
        ):
            status = cli.main()

        return (
            status,
            connection.outcomes,
            output.call_args.args[0],
        )

    def test_invalid_acknowledgement_rolls_back(self):
        status, outcomes, payload = (
            self.run_with_mocked_database(
                (RECORD, "false")
            )
        )

        self.assertEqual(status, 70)
        self.assertEqual(outcomes, ["rollback"])
        self.assertIs(payload["ok"], False)

        self.assertEqual(
            payload["error"]["code"],
            "PERSISTENCE_ERROR",
        )

    def test_valid_acknowledgement_commits(self):
        status, outcomes, payload = (
            self.run_with_mocked_database(
                (RECORD, True)
            )
        )

        self.assertEqual(status, 0)
        self.assertEqual(outcomes, ["commit"])
        self.assertIs(payload["ok"], True)
        self.assertIs(payload["created"], True)


if __name__ == "__main__":
    unittest.main()
