"""Regression tests: semantic acknowledgement before PostgreSQL commit."""

import os
import sys
import unittest

from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

for parent in Path(__file__).resolve().parents:
    source = parent / "pipelines" / "src"

    if source.is_dir():
        sys.path.insert(0, str(source))
        break
else:
    raise RuntimeError("PIPELINE_SOURCE_NOT_FOUND")

from lotuslearn_pipeline import teacher_intervention_cli as cli

RECORD = {
    "interventionKey": "bfa426ba-74df-438b-8df4-0cf4f3a3bf77",
    "studentKey": "synthetic-student",
    "actionType": "probe_understanding",
    "analysisKey": None,
    "createdAt": "2026-11-29T00:00:00.123456Z",
    "provenance": {
        "source": "classroom-world",
        "nested": {"a": 1, "b": 2},
    },
}


class Cursor:
    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


class Connection:
    def __init__(self):
        self.outcome = None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, *_):
        self.outcome = (
            "rollback" if exc_type else "commit"
        )
        return False

    def cursor(self):
        return Cursor()


class SemanticAckTests(unittest.TestCase):
    def invoke(self, repository_result):
        connection = Connection()

        with (
            patch.dict(
                os.environ,
                {
                    "LOTUSLEARN_DATABASE_URL": "synthetic",
                },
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
                return_value=(repository_result, True),
            ),
            patch.object(cli, "_emit") as output,
        ):
            status = cli.main()

        return (
            status,
            connection.outcome,
            output.call_args.args[0],
        )

    def test_exact_acknowledgement_commits(self):
        status, tx, payload = self.invoke(dict(RECORD))

        self.assertEqual(
            (status, tx),
            (0, "commit"),
        )

        self.assertIs(payload["ok"], True)

        self.assertIsInstance(
            payload["intervention"]["createdAt"],
            datetime,
        )

    def test_equivalent_timestamp_and_trimmed_fields_commit(self):
        record = dict(RECORD)

        record["createdAt"] = (
            "2026-11-29T07:00:00.123456+07:00"
        )

        record["studentKey"] = " synthetic-student  "

        status, tx, payload = self.invoke(record)

        self.assertEqual(
            (status, tx),
            (0, "commit"),
        )

        self.assertEqual(
            payload["intervention"]["createdAt"],
            datetime(
                2026,
                11,
                29,
                0,
                0,
                0,
                123456,
                tzinfo=timezone.utc,
            ),
        )

    def test_wrong_identity_rolls_back(self):
        scenarios = (
            (
                "interventionKey",
                "11f426ba-74df-438b-8df4-0cf4f3a3bf77",
            ),
            (
                "studentKey",
                "different-student",
            ),
            (
                "actionType",
                "provide_hint",
            ),
            (
                "analysisKey",
                "other-analysis",
            ),
            (
                "createdAt",
                "2026-11-29T00:00:00.123457Z",
            ),
            (
                "provenance",
                {"source": "other"},
            ),
        )

        for name, modified in scenarios:
            with self.subTest(name=name):
                record = dict(RECORD)
                record[name] = modified

                status, tx, payload = self.invoke(
                    record
                )

                self.assertEqual(
                    (status, tx),
                    (70, "rollback"),
                )

                self.assertEqual(
                    payload["error"]["code"],
                    "PERSISTENCE_ERROR",
                )

    def test_malformed_record_rolls_back(self):
        for record in (
            None,
            [],
            {**RECORD, "extra": True},
        ):
            with self.subTest(record=repr(record)):
                status, tx, payload = self.invoke(
                    record
                )

                self.assertEqual(
                    (status, tx),
                    (70, "rollback"),
                )

                self.assertIs(
                    payload["ok"],
                    False,
                )

    def test_reordered_json_provenance_commits(self):
        record = dict(RECORD)

        record["provenance"] = {
            "nested": {"b": 2, "a": 1},
            "source": "classroom-world",
        }

        status, tx, _ = self.invoke(record)

        self.assertEqual(
            (status, tx),
            (0, "commit"),
        )


if __name__ == "__main__":
    unittest.main()
