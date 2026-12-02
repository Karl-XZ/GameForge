"""Linux worker regressions: python -m unittest discover -s worker -p 'test_*.py'."""
import ast
import difflib
import importlib.util
import json
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('studio', ROOT / 'worker/studio.py')
studio = importlib.util.module_from_spec(spec)
spec.loader.exec_module(studio)

# Load the real adopt method without importing unrelated runtime dependencies.
tree = ast.parse((ROOT / 'worker/evolve.py').read_text(encoding='utf-8'))
cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == 'Evolution')
adopt = next(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == 'adopt')
namespace = dict(json=json, studio=studio, difflib=difflib, english_keys=lambda x: x, GENES=['mechanic'])
exec(compile(ast.fix_missing_locations(ast.Module(body=[adopt], type_ignores=[])), 'evolve.py', 'exec'), namespace)


class StudioTests(unittest.TestCase):
    def test_top_level_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / 'run.jsonl'
            log.write_text('null\n' + json.dumps({'type': 'error', 'message': 'provider unavailable'}) + '\n')
            self.assertEqual(studio.summarize_log(log)['error'], 'provider unavailable')

    def test_current_invocation_does_not_inherit_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / 'run.jsonl'
            old = json.dumps({'type': 'final', 'text': 'old', 'reason': {'kind': 'completed'}}) + '\n'
            log.write_bytes(old.encode() + b'{"type":"error","message":"new failure"}\n')
            summary = studio.summarize_log(log, len(old.encode()))
            self.assertIsNone(summary['reason'])
            self.assertEqual(summary['error'], 'new failure')

    def test_run_captures_stderr_and_redacts_credential(self):
        class FailedProcess:
            returncode = 1
            def __init__(self, command, **kwargs):
                kwargs['stderr'].write('provider rejected secret-value\n')
            def poll(self):
                return self.returncode
        with tempfile.TemporaryDirectory() as tmp, patch.object(studio, 'dsh_binary', return_value='/fake/dsh'), patch.object(studio.subprocess, 'Popen', FailedProcess), patch.dict(studio.os.environ, {'DEEPSEEK_API_KEY': 'secret-value'}):
            result = studio.run_team(tmp, 'task', Path(tmp) / 'run.jsonl')
            self.assertEqual(result['exit'], 1)
            self.assertIn('[REDACTED]', result['error'])
            self.assertNotIn('secret-value', str(result))

    def test_nonzero_exit_cannot_pass_inherited_html(self):
        result = dict(exit=1, error='boot error', toolCalls=0, session=None)
        with patch.object(studio, 'run_team', return_value=result), patch.object(studio, 'validate', return_value=(True, 'ok')) as gate:
            actual = studio.build_with_fixup('.', 'task', 'log', 1)
        self.assertFalse(actual['valid'])
        gate.assert_not_called()

    def test_silent_exit_cannot_pass(self):
        self.assertIsNotNone(studio.execution_failure(dict(exit=0, toolCalls=0)))
        self.assertIsNotNone(studio.execution_failure(dict(exit=0, toolCalls=0, reason='completed')))

    def test_changed_completed_build_passes(self):
        result = dict(exit=0, toolCalls=1, reason='completed', session='s')
        with patch.object(studio, 'run_team', return_value=result), patch.object(studio, 'validate', return_value=(True, 'ok')):
            self.assertTrue(studio.build_with_fixup('.', 'task', 'log', 1)['valid'])

    def test_failed_fixup_cannot_pass(self):
        first = dict(exit=0, toolCalls=2, reason='completed', session='s', minutes=1, final='draft')
        retry = dict(exit=1, toolCalls=0, error='provider error', minutes=1)
        with patch.object(studio, 'run_team', side_effect=[first, retry]), patch.object(studio, 'validate', side_effect=[(False, 'syntax'), (True, 'inherited')]):
            self.assertFalse(studio.build_with_fixup('.', 'task', 'log', 1)['valid'])

    def test_deadline_build_can_be_validated(self):
        self.assertIsNone(studio.execution_failure(dict(exit=-15, toolCalls=3, timedOut=True,
                          selftest={'verdict':'RUNS','sourceHash':'a'*64},error='flush on a closed handle')))
        self.assertIsNotNone(studio.execution_failure(dict(exit=-15,toolCalls=3,timedOut=True)))

    def adopt(self, changed, submission):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'baseline').mkdir()
            (root / 'baseline/index.html').write_text('parent')
            folder = root / 'child'
            folder.mkdir()
            (folder / 'index.html').write_text('child' if changed else 'parent')
            if submission:
                (folder / 'SUBMISSION.json').write_text(json.dumps({'changes': ['visible change']}))
            species = dict(team={'index': 1}, id='g1c0', status='embryo')
            namespace['adopt'](types.SimpleNamespace(root=root), species, {'source': 'baseline'}, folder, {'valid': True})
            return species

    def test_unchanged_parent_rejected(self):
        self.assertEqual(self.adopt(False, True)['status'], 'stillborn')

    def test_missing_submission_rejected(self):
        self.assertEqual(self.adopt(True, False)['status'], 'stillborn')

    def test_changed_with_submission_accepted(self):
        species = self.adopt(True, True)
        self.assertEqual(species['status'], 'embryo')
        self.assertGreater(species['diffLines'], 0)


if __name__ == '__main__':
    unittest.main()
