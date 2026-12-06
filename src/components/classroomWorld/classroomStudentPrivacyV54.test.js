
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  captureTeacherInterventionFeedbackTargetV53 as capture,
  createClassroomInterventionFeedbackV53 as present
} from './classroomInterventionFeedbackV53.js';

const files=['ClassroomWorld.jsx','EliteClassroomPreviewWorld.jsx']
  .map(name=>fs.readFileSync(new URL('./'+name,import.meta.url),'utf8'));

test('No DOM data-student-key in Elite and Legacy',()=>{
  files.forEach(s=>assert.doesNotMatch(s,/data-student-key\s*=/));
});

test('Legacy visible studentKey removed',()=>{
  assert.doesNotMatch(files[0],/\{selectedStudent\.studentKey\}/);
});

test('Internal key and safe visible label preserved',()=>{
  const s={studentKey:'qa-123',safeLabel:'Student 10'};
  const m=present({status:{phase:'success'},selectedStudent:s,target:capture(s)});
  assert.equal(m.studentKey,'qa-123');
  assert.equal(m.studentLabel,'Student 10');
  assert.equal(m.role,'status');
});

test('Missing label never falls back to key',()=>{
  const s={studentKey:'qa-private-999'};
  assert.equal(capture(s).label,'SELECTED STUDENT');
  assert.equal(
    present({status:{phase:'pending'},selectedStudent:s,target:capture(s)}).studentLabel,
    'SELECTED STUDENT'
  );
});

test('Unsafe label containing key rejected',()=>{
  const s={studentKey:'qa-private-999',safeLabel:'qa-private-999'};
  const target={studentKey:s.studentKey,label:'Selected qa-private-999'};
  assert.equal(
    present({status:{phase:'success'},selectedStudent:s,target}).studentLabel,
    'SELECTED STUDENT'
  );
});

test('Different student is fail-closed',()=>{
  const target=capture({studentKey:'student-10',safeLabel:'Student 10'});
  assert.equal(
    present({
      status:{phase:'success'},
      selectedStudent:{studentKey:'student-09',safeLabel:'Student 09'},
      target
    }),
    null
  );
});

test('All phases preserve role and aria-live',()=>{
  const s={studentKey:'student-10',safeLabel:'Student 10'};
  for(const [phase,role,live] of [
    ['pending','status','polite'],
    ['success','status','polite'],
    ['conflict','alert','assertive'],
    ['error','alert','assertive']
  ]){
    const m=present({status:{phase},selectedStudent:s,target:capture(s)});
    assert.equal(m.role,role);
    assert.equal(m.ariaLive,live);
    assert.ok(m.title);
    assert.ok(m.buttonLabel);
  }
});

test('R6 UI event and FPS target do not reveal internal identity', () => {
  const legacy = files[0];
  const fps = fs.readFileSync(
    new URL('./classroomRetroFpsPipeline.js', import.meta.url),
    'utf8'
  );

  assert.match(
    legacy,
    /detail:\s*\{\s*type:\s*"intervention-requested"\s*\}/
  );

  assert.doesNotMatch(
    legacy,
    /detail:\s*\{\s*studentKey\s*:/
  );

  assert.match(
    fps,
    /function onInterventionUiEvent\(\)\s*\{\s*notifyIntervention\(null\);\s*\}/
  );

  assert.match(
    fps,
    /normalizedTarget\s*\?\s*"TARGET: LOCKED"\s*:\s*"TARGET: NONE"/
  );

  assert.doesNotMatch(
    fps,
    /`TARGET: \$\{normalizedTarget\}`/
  );
});