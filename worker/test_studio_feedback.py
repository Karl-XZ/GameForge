import importlib.util,json,os,subprocess,tempfile,unittest,hashlib
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('studio',Path(__file__).with_name('studio.py'));studio=importlib.util.module_from_spec(spec);spec.loader.exec_module(studio)
HTML=b'<html><script>window.GameAgentBridge={ready:true}</script></html>'
class FeedbackTests(unittest.TestCase):
 def test_team_keeps_browser_install_path_without_other_provider_keys(self):
  with patch.dict(os.environ,{'PLAYWRIGHT_BROWSERS_PATH':'/opt/playwright','QWEN_API_KEY':'private'}):
   env=studio.team_env();self.assertEqual(env['PLAYWRIGHT_BROWSERS_PATH'],'/opt/playwright');self.assertNotIn('QWEN_API_KEY',env)
 def test_frozen_draft_fixed_command_and_credential_free_browser(self):
  with tempfile.TemporaryDirectory() as temporary:
   root=Path(temporary);work=root/'team';work.mkdir();(work/'index.html').write_bytes(HTML);(work/'assets').mkdir();(work/'assets/hero.png').write_bytes(b'sprite')
   feedback=studio.LivePlaytests(work,root/'journal.jsonl');seen=[]
   def fake(command,**kwargs):
    self.assertEqual(command[:2],studio.playtest_argv());self.assertNotIn('DEEPSEEK_API_KEY',kwargs['env']);self.assertNotIn('QWEN_API_KEY',kwargs['env'])
    snapshot=Path(command[-1]);self.assertNotEqual(snapshot,work);seen.append((snapshot/'index.html').read_bytes());self.assertEqual((snapshot/'assets/hero.png').read_bytes(),b'sprite')
    shots=snapshot/'.playtest';shots.mkdir();(shots/'shot-1-title.png').write_bytes(b'png')
    return subprocess.CompletedProcess(command,0,json.dumps({'verdict':'RUNS','errors':[],'shots':['old']}),'')
   with patch.dict(os.environ,{'DEEPSEEK_API_KEY':'private-one','QWEN_API_KEY':'private-two'}),patch.object(studio.subprocess,'run',side_effect=fake):
    feedback.check(hashlib.sha256(HTML).hexdigest());(work/'index.html').write_bytes(HTML+b'changed');feedback.start();result=feedback.close()
   self.assertEqual(seen,[HTML,HTML+b'changed']);self.assertEqual(result['controllerPlaytests'],2);self.assertEqual(result['selftest']['sourceHash'],hashlib.sha256(HTML+b'changed').hexdigest())
   report=json.loads((work/'.playtest/controller-report.json').read_text(encoding='utf8'));self.assertEqual(report['shots'],['.playtest/controller-2-shot-1-title.png']);self.assertEqual(len((root/'journal.jsonl').read_text(encoding='utf8').splitlines()),2)
 def test_symlink_assets_rejected_before_execution(self):
  with tempfile.TemporaryDirectory() as temporary:
   work=Path(temporary);(work/'index.html').write_bytes(HTML);feedback=studio.LivePlaytests(work,work/'journal.jsonl')
   with patch.object(Path,'is_symlink',return_value=True),patch.object(studio.subprocess,'run') as execute:feedback.check(hashlib.sha256(HTML).hexdigest())
   execute.assert_not_called();self.assertEqual(feedback.report['verdict'],'SELFTEST_ERROR')
 def test_browser_failure_cannot_pass_static_gate(self):
  result={'exit':0,'reason':'completed','toolCalls':2,'session':None,'selftest':{'verdict':'CRASH_OR_NOT_READY','errors':['ReferenceError']}}
  with patch.object(studio,'run_team',return_value=result),patch.object(studio,'validate',return_value=(True,'ok')):
   actual=studio.build_with_fixup('.', 'task', 'log', 1)
  self.assertFalse(actual['valid']);self.assertIn('Trusted browser',actual['gate'])
 def test_deadline_checkpoint_is_reused_only_with_matching_trusted_source(self):
  with tempfile.TemporaryDirectory() as temporary:
   root=Path(temporary);work=root/'team';work.mkdir();(work/'index.html').write_bytes(HTML);log=root/'team.jsonl';log.write_text('')
   fingerprint=hashlib.sha256(HTML).hexdigest();result={'exit':0,'toolCalls':4,'timedOut':True,'stopped':False,'error':'flush on a closed handle','selftest':{'verdict':'RUNS','sourceHash':fingerprint}}
   log.with_suffix('.result.json').write_text(json.dumps({'sourceHash':fingerprint,'result':result}))
   with patch.object(studio,'validate',return_value=(True,'ok')):
    self.assertTrue(studio.resumable(work,log)['valid']);(work/'index.html').write_bytes(HTML+b'changed');self.assertIsNone(studio.resumable(work,log))
if __name__=='__main__':unittest.main()
