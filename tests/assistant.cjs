// Exercise the production bundles with extension messaging, detached documents and two simulated providers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const bundle = name => fs.readFileSync('dist/src/' + name + '.js', 'utf8');
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(condition) {
  for (let i = 0; i < 100; i++) { if (condition()) return; await wait(10); }
  assert.ok(condition(), 'Timed out waiting for the panel');
}

function extension(storage, network, permissions, fetchUpdate = () => ({ ok: false, status: 404 })) {
  const pages = new Map();
  const changes = [];
  const session = {};
  function context(name, url, html, id) {
    const dom = new JSDOM(html, { url, runScripts:'outside-only' });
    if (id > 0) dom.reconfigure({ windowTop:pages.get(0).w });
    const w = dom.window;
    w.CSS = { escape: s => s };
    w.fetch = (url, options) => url.endsWith('/latest/download/syncshare-version.json') ? fetchUpdate() : network(url, options);
    w.AbortSignal.timeout = AbortSignal.timeout;
    let root;
    const attach = w.Element.prototype.attachShadow;
    w.Element.prototype.attachShadow = function(opts) { root = attach.call(this, opts); return root; };
    const listeners = [];
    const sender = { url, frameId:id, tab:{ id:1 } };
    const deliver = (message, from) => {
      for (const fn of listeners) {
        const result = fn(structuredClone(message), from);
        if (result !== undefined) return Promise.resolve(result);
      }
      return Promise.resolve();
    };
    w.browser = Object.assign(new w.Object(), {
      permissions,
      runtime: {
        getURL: path => 'chrome-extension://test/' + path,
        getManifest: () => ({ name: 'ShareSync', version: '1.0', background: { service_worker: 'src/background.js' } }),
        onInstalled: { addListener() {} }, onStartup: { addListener() {} },
        onMessage:{ addListener: f => listeners.push(f) }, sendMessage: msg => background.deliver(msg, sender)
      },
      alarms: { onAlarm: { addListener() {} } },
      tabs:{ sendMessage: (_, msg, target) => pages.get(target.frameId).deliver(msg), query: async () => [{ url }] },
      storage:{ local:{
        get: async keys => Object.fromEntries([].concat(keys).filter(k => k in storage).map(k => [k, storage[k]])),
        set: async data => {
          Object.assign(storage, data);
          const change = Object.fromEntries(Object.entries(data).map(([k,v]) => [k, { newValue:v }]));
          changes.forEach(fn => fn(change, 'local'));
        }
      }, session: {
        get: async key => ({ [key]: session[key] }),
        set: async items => { Object.assign(session, items); }
      }, onChanged:{ addListener: f => changes.push(f) } },
      webNavigation:{ getAllFrames: async () => [...pages.values()].map(p => ({ frameId:p.id,url:p.url })) }
    });
    const page = { id, url, w, deliver, get root(){return root;}, start:() => w.eval(bundle(name)) };
    if (id != null) pages.set(id, page);
    return page;
  }
  const background = context('background','https://background.invalid','',null);
  background.start();
  return (url, html, frameId = 0) => {
    const p = context('assistant', url, html, frameId);
    p.start();
    return p;
  };
}
const ok = data => Promise.resolve({ ok:true, json:async () => data });
const textField = (id, question, value='') => '<div class="wrapper-problem-response"><label class="problem-group-label">' +
  question + '</label><input type="text" id="' + id + '" value="' + value + '"></div>';

test('opening the quiz panel checks for updates and shows the newer version', async () => {
  let requests = 0;
  const open = extension({ language: 'en' }, () => assert.fail('Unexpected provider request'), undefined, () => {
    requests++;
    return ok({ version: '1.1', tag: 'build-8-abcdef0',
      packages: { 'syncshare-chrome.zip': { size: 4000, digest: 'a'.repeat(64) } } });
  });
  const page = open('https://courses.openedu.ru/courses/course-v1:A+B+C/unit', textField('answer', 'What is the capital of France?'));
  try {
    await until(() => page.root.querySelector('.status').textContent === 'Fields with answers: 0 of 1.');
    assert.equal(requests, 0);
    page.root.querySelector('.launcher').click();
    await until(() => [...page.root.querySelectorAll('footer button')].some(button =>
      !button.hidden && button.textContent === 'ShareSync 1.1 is available'));
    assert.equal(requests, 1);
  } finally { page.w.close(); }
});

test('the panel follows the saved language and localizes Gemini service errors', async () => {
  const storage = { aiProvider: 'Gemini', 'ai:Gemini': { key: 'demo-key', model: 'gemini-demo' } };
  let aiRequests = 0;
  const open = extension(storage, async url => {
    assert.match(url, /streamGenerateContent$/);
    aiRequests++;
    if (aiRequests === 1) return { ok: false, status: 503, json: async () => ({ error: { code: 503, status: 'UNAVAILABLE' } }) };
    return ok([{ candidates: [{ content: { parts: [{ text: '{"answers":["Paris"]}' }] }, finishReason: 'STOP' }] }]);
  });
  const page = open('https://courses.openedu.ru/courses/course-v1:A+B+C/unit', textField('answer', 'What is the capital of France?'));
  const $ = selector => page.root.querySelector(selector);
  try {
    await until(() => $('.status').textContent.includes('из 1 полей'));
    assert.equal($('h2').textContent, 'Ответы');
    await page.w.browser.storage.local.set({ language: 'en' });
    await until(() => $('.status').textContent === 'Fields with answers: 0 of 1.');
    assert.equal($('h2').textContent, 'Answers');
    assert.match($('.notes').textContent, /Select PolyVSP pages/);
    assert.equal($('.ai').textContent, 'Ask AI');
    $('.ai').click();
    await until(() => $('.diagnostics pre').textContent.includes('API status: UNAVAILABLE'));
    assert.match($('.notes').textContent, /HTTP 503 · service temporarily unavailable/);
    assert.match($('.diagnostics pre').textContent, /Question 1/);
    $('.ai').click();
    await until(() => $('.list b')?.textContent === 'Paris');

    await page.w.browser.storage.local.set({ language: 'ru' });
    await until(() => $('.status').textContent.includes('из 1 полей'));
    assert.equal($('.ai').textContent, 'Спросить ИИ');
    assert.equal($('.list b')?.textContent, 'Paris');
    assert.equal(aiRequests, 2);
  } finally { page.w.close(); }
});

test('OpenEdu asks once, remembers both sources, fills blanks and allows an explicit alternative', async () => {
  const storage = { skipKey:'key', device:'device', 'poly:A+B+C':['https://polyvsp.ru/course/'] };
  const html = textField('answer','What is the capital of France?') + textField('mine','What is the capital of Spain?', 'Madrid');
  const page = extension(storage, (url, req) => {
    if (url.includes('polyvsp.ru')) return { ok:true, text:async () => '<table><tr><td>What is the capital of France?</td><td>Paris</td></tr></table>' };
    const body = JSON.parse(req.body);
    assert.equal(body.course,'course-v1:A+B+C');
    return ok({ results:[{ index:0, found:true, answer:'Lyon', confidence:'exact' }] });
  });
  const p = page('https://courses.openedu.ru/courses/course-v1:A+B+C/unit', html);
  const $ = s => p.root.querySelector(s);
  try {
    await until(() => $('.prompt button'));
    assert.equal($('section').hidden,false);
    assert.equal(p.w.document.querySelector('#answer').value,'');
    $('.primary').click();
    [...p.root.querySelectorAll('.prompt button')].find(b => b.textContent === 'PolyVSP').click();
    await until(() => p.w.document.querySelector('#answer').value === 'Paris' && !$('.option').disabled);
    assert.equal(storage.preference,'PolyVSP');
    assert.equal(p.w.document.querySelector('#mine').value,'Madrid');
    await until(() => !$('.link').disabled);
    $('.list details').open = true;
    [...p.root.querySelectorAll('.list details:first-child .option')].find(b => b.textContent.includes('Lyon')).click();
    await until(() => p.w.document.querySelector('#answer').value === 'Lyon');
    assert.equal(storage.preference,'PolyVSP');
    const next = page('https://courses.openedu.ru/courses/course-v1:A+B+C/next',html);
    try {
      await until(() => next.root.querySelector('summary b'));
      assert.equal(next.root.querySelector('summary b').textContent,'Paris');
      assert.equal(next.root.querySelector('.prompt').hidden,true);
    } finally { next.w.close(); }
  } finally { p.w.close(); }
});

test('Moodle fills ddwtos by group and actual choice value, preserves occupied gaps and never submits', async () => {
  const drops = [1,2,3,4].map((n,i) => '<span class="drop place'+n+' group'+(i<2?1:2)+'"></span>').join(' then ');
  const inputs = [1,2,3,4].map((n,i) => '<input type="hidden" class="placeinput place'+n+' group'+(i<2?1:2)+'" value="'+(i===1?2:0)+'">').join('');
  const words = '<span class="draghome unplaced group1 choice2">tired</span><span class="draghome unplaced group1 choice5">surprising</span><span class="draghome unplaced group2 choice7">bored</span>';
  const html = '<form><div class="que ddwtos"><div class="qtext">Complete: '+drops+'</div>'+inputs+words+'</div></form>';
  const page = extension({ skipKey:'key', device:'dev' }, (url, req) => {
    assert.ok(url.endsWith('/api/moodle/search'));
    const body = JSON.parse(req.body);
    assert.deepEqual(body.items[0].gaps.map(g => g.choices),[['tired','surprising'],['tired','surprising'],['bored'],['bored']]);
    return ok({ results:[{ index:0, found:true, gaps:[{select:1},{select:1},{select:0},{select:0}] }] });
  });
  const p = page('https://school.test/mod/quiz/attempt.php?attempt=2',html);
  // A small stand-in for the widget. Only its drop listener may change placeinput.
  let moving;
  for (const el of p.w.document.querySelectorAll('.drop, .draghome')) {
    el.getBoundingClientRect = () => ({ left:0, top:0, width:80, height:24 });
  }
  p.w.document.addEventListener('mousedown', e => { moving = e.target.closest('.draghome.unplaced'); });
  p.w.document.addEventListener('mouseup', e => {
    if (!moving || !e.target.matches('.drop')) return;
    const place = e.target.className.match(/place(\d+)/)[1];
    const choice = moving.className.match(/choice(\d+)/)[1];
    p.w.document.querySelector('input.place' + place).value = choice;
    moving.classList.remove('unplaced');
    moving.classList.add('placed', 'inplace' + place);
    moving = null;
  });
  let submits = 0, changes = 0;
  p.w.document.addEventListener('submit', () => submits++);
  p.w.document.addEventListener('change', () => changes++);
  try {
    await until(() => p.root.querySelectorAll('.list details').length === 4);
    p.root.querySelector('.primary').click();
    await until(() => p.w.document.querySelector('.placeinput.place3').value === '7');
    assert.deepEqual([...p.w.document.querySelectorAll('input')].map(i => i.value),['5','2','7','0']);
    assert.equal(submits,0);
    assert.equal(changes,2);
  } finally { p.w.close(); }
});

test('one top panel fills an OpenEdu subframe when SkipEdu is unavailable and rejects stale fields', async () => {
  const page = extension({ 'poly:A+B+C':['https://polyvsp.ru/course/'], skipKey:'key' }, url => {
    if (url.includes('polyvsp')) return { ok:true, text:async () => '<table><tr><td>Pick an ocean</td><td>Atlantic</td></tr></table>' };
    return Promise.reject(Error('offline'));
  });
  const p = page('https://apps.openedu.ru/learning/course/course-v1:A+B+C/unit','');
  const html = '<div class="wrapper-problem-response"><legend>Pick an ocean</legend>' +
    '<label><input type="radio" name="o">Atlantic</label><label><input type="radio" name="o">Pacific</label></div>';
  const f = page('https://courses.openedu.ru/xblock/quiz',html,7);
  try {
    await until(() => p.root.querySelector('.list details'));
    assert.equal(f.root,undefined);
    assert.match(p.root.querySelector('.notes').textContent,/offline/);
    const old = f.w.document.querySelector('input');
    const fresh = old.cloneNode();
    old.replaceWith(fresh);
    p.root.querySelector('.primary').click();
    await until(() => p.root.querySelector('.status').textContent.includes('Страница изменилась'));
    assert.equal(fresh.checked,false);
    p.root.querySelector('.primary').click();
    await until(() => fresh.checked);
  } finally { f.w.close(); p.w.close(); }
});

const moodlePage = '<body class="course-19 cmid-27"><div class="usermenu"><a href="/user/profile.php?id=43">Profile</a></div>';
const moodleQuestion = '<div class="que multichoice"><input class="questionflagpostdata" type="hidden" ' +
  'data-original-value="qid=810" value="qid=999&amp;sesskey=private"><div class="qtext"><b>' +
  'According to anthropological determinism, criminality was thought to be _____.</b></div><div class="answer">' +
  ['adopted','inherited'].map((word, i) => '<div><input type="radio" name="answer" id="r'+i+'" aria-labelledby="l'+i+'">' +
    '<div id="l'+i+'"><span class="answernumber">a. </span>'+word+'</div></div>').join('') + '</div></div>';

test('Moodle gets SyncShare v2 suggestions without SkipEdu and fills the matching shuffled option', async () => {
  const requests = [];
  const page = extension({}, (raw, options) => {
    const url = new URL(raw);
    requests.push(url);
    assert.equal(url.origin + url.pathname, 'https://syncshare.ru/api/v2/quiz/solution');
    assert.equal(options.credentials, 'omit');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      client:'1.0', host:'school.test', courseId:'19', quizId:'27', attemptId:'81', moodleId:'43',
      questionId:'810', questionType:'multichoice', questionIdentity:'57319286'
    });
    return ok([{ anchor:[], suggestions:[
      { label:'inherited', correctness:2, confidence:0.96, data:{anchor:['inherited']} },
      { label:'унаследованный', correctness:2, confidence:0.80, data:{anchor:['унаследованный']} }
    ], submissions:[{ label:'adopted', correctness:0, data:{anchor:['adopted']} }] }]);
  });
  const p = page('https://school.test/mod/quiz/attempt.php?attempt=81', moodlePage + moodleQuestion);
  try {
    await until(() => p.root.querySelector('summary b'));
    assert.equal(requests.length, 1);
    assert.equal(p.root.querySelector('summary b').textContent,'inherited');
    const choices = [...p.root.querySelectorAll('.option')];
    assert.equal(choices.length,2);
    assert.match(choices[0].textContent,/96%/);
    assert.match(choices[1].textContent,/унаследованный/);
    assert.equal(choices[1].disabled,true);
    assert.equal(p.root.querySelector('.notes').textContent,'');
    p.root.querySelector('.primary').click();
    await until(() => p.w.document.getElementById('r1').checked);
    assert.equal(p.w.document.getElementById('r0').checked,false);
  } finally { p.w.close(); }
});

test('SyncShare looks up unflagged questions by identity and distinguishes server failures and locks from no hits', async () => {
  const html = moodlePage + moodleQuestion.replace(/<input class="questionflagpostdata"[^>]+>/,'') +
    '<div class="que shortanswer"><div class="qtext">A second question?</div><div class="answer"><input type="text"></div></div>';
  let offline = true;
  const page = extension({}, raw => {
    const params = new URL(raw).searchParams;
    assert.equal(params.has('questionId'), false);
    if (params.get('questionType') === 'shortanswer') {
      return ok([{ anchor:[], suggestions:[{ label:'Found', data:'Found', correctness:2 }] }]);
    }
    if (offline) return Promise.resolve({ ok:false,status:503 });
    return ok([{anchor:[], suggestionsLock:{message:'Требуется подписка'},suggestions:[]}]);
  });
  const p = page('https://school.test/mod/quiz/attempt.php?attempt=81', html);
  try {
    await until(() => p.root.querySelector('.notes').textContent.includes('503'));
    assert.equal(p.root.querySelector('summary b').textContent,'Found');
    offline = false;
    p.root.querySelector('footer .link').click();
    await until(() => p.root.querySelector('.notes').textContent.includes('Требуется подписка'));
    assert.equal(p.root.querySelectorAll('.list details').length,1);
  } finally { p.w.close(); }
});

test('Moodle match associates each SyncShare solution with its named row, including after a question swap', async () => {
  const rows = ['Australia', 'Austria'].map(name => '<tr><td class="text">' + name + '</td><td><select>' +
    '<option value="">Choose</option><option value="2">Vienna</option><option value="3">Canberra</option></select></td></tr>');
  const html = moodlePage + '<div class="que match"><input class="questionflagpostdata" type="hidden" value="qid=420">' +
    '<div class="qtext">Match each country with its capital</div><table class="answer">' + rows.join('') + '</table></div>';
  const ids = [];
  const page = extension({}, raw => {
    ids.push(new URL(raw).searchParams.get('questionId'));
    return ok([{anchor:['Austria'], suggestions:[{label:'Vienna',data:'Vienna',correctness:2}]}]);
  });
  const p = page('https://school.test/mod/quiz/attempt.php?attempt=81', html);
  try {
    await until(() => p.root.querySelector('summary b'));
    const flag = p.w.document.querySelector('.questionflagpostdata');
    flag.value = 'qid=421';
    p.root.querySelector('.primary').click();
    await until(() => p.root.querySelector('.status').textContent.includes('Страница изменилась'));
    assert.deepEqual(ids,['420','421']);
    p.root.querySelector('.primary').click();
    await until(() => p.w.document.querySelectorAll('select')[1].value === '2');
    assert.equal(p.w.document.querySelector('select').value,'');
  } finally { p.w.close(); }
});

test('dl-hum compound question uses course metadata and maps source answers to the Moodle subquestion index', async () => {
  const html = '<script>M.cfg={"courseId":19,"userId":43,"contextInstanceId":27};</script>' +
    '<div class="que multianswer"><div class="formulation">One <input name="q1:1_sub5_answer" type="text"> two ' +
    '<select class="select" name="q1:1_sub2_answer"><option value=""></option><option value="2">Yes</option></select></div></div>';
  const page = extension({}, url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('questionType'),'multianswer');
    assert.equal(params.get('moodleId'),'43');
    assert.equal(params.get('courseId'),'19');
    assert.equal(params.get('quizId'),'27');
    // v2 hashes "One  two ", then the select options, then the text control.
    const identity = text => [...text].reduce((n,c) => n + 31*c.charCodeAt(0), 7);
    const compound = (...parts) => parts.reduce((n,p) => n+(p<<5)-p,7);
    assert.equal(params.get('questionIdentity'),String(compound(compound(identity('onetwo'),compound(identity('yes'))),0)));
    return ok([{anchor:{index:2,__type:'cb'}, suggestions:[{label:'Yes',data:'Yes',correctness:2}]},
      {anchor:{index:5,__type:'sa'}, suggestions:[{label:'First',data:'First',correctness:2}]}]);
  });
  const p = page('https://dl-hum.spbstu.ru/mod/quiz/attempt.php?attempt=81', html);
  try {
    await until(() => p.root.querySelectorAll('.list details').length === 2);
    p.root.querySelector('.primary').click();
    await until(() => p.w.document.querySelector('select').value === '2');
    assert.equal(p.w.document.querySelector('input').value,'First');
  } finally { p.w.close(); }
});

const aiResponses = {
  Gemini: { host:'generativelanguage.googleapis.com', key:'x-goog-api-key', format: t => [
    {candidates:[{content:{parts:[{thought:true,text:'internal'},{text:t.slice(0,6)}]}}]},
    {candidates:[{content:{parts:[{text:t.slice(6)}]},finishReason:'STOP'}]}
  ] },
  OpenAI: { host:'api.openai.com', key:'Authorization', format: t => ({output:[{type:'message',content:[{type:'output_text',text:t}]}]}) },
  Claude: { host:'api.anthropic.com', key:'x-api-key', format: t => ({content:[{type:'text',text:t}]}) },
  DeepSeek: { host:'api.deepseek.com', key:'Authorization', format: t => ({choices:[{message:{content:t}}]}) },
  Custom: { host:'inference.example:8443', endpoint:'https://inference.example:8443/gateway/v1/chat/completions',
    key:'Authorization', format: t => ({choices:[{message:{content:t}}]}) }
};

for (const [name, api] of Object.entries(aiResponses)) {
  test(name + ' solves the six-card Moodle question on demand using only its own key', async () => {
    const words = ['gang','raid','reward','investigators','witness','cash'];
    const locations = ['large','about the','from a','involved in the','Police','add to the'];
    const drops = locations.map((s,i) => s + ' <span class="place'+(i+1)+' drop active group1">Blank</span>').join(' ');
    const cards = words.map((w,i) => '<span class="draghome choice'+(i+1)+' group1 dragplaceholder">'+w+'</span>'+
      '<span class="draghome user-select-none choice'+(i+1)+' group1 unplaced">'+w+'</span>').join(' ');
    const places = words.map((_,i) => '<input type="hidden" class="placeinput place'+(i+1)+' group1" value="0">').join('');
    const html = '<form><div class="que ddwtos"><div class="formulation"><div class="qtext">'+drops+'</div>'+cards+places+'</div></div></form>';
    const indices = [2,0,5,1,3,4];
    let calls = 0;
    const page = extension({ aiProvider:name, ['ai:'+name]:{key:'test-'+name,model:'test-model',endpoint:api.endpoint} }, (url, request) => {
      calls++;
      assert.equal(new URL(url).host,api.host);
      if (api.endpoint) assert.equal(url, api.endpoint);
      assert.match(request.headers[api.key],new RegExp('test-'+name+'$'));
      assert.equal(request.credentials,'omit');
      assert.match(request.body,/\{\{sub\}\}/);
      assert.match(request.body,/investigators/);
      assert.doesNotMatch(request.body,/school\.test|spbstu|attempt=|test-(?:OpenAI|Gemini|DeepSeek|Claude|Custom)/);
      return ok(api.format(JSON.stringify({answers:indices.map(i=>[i])})));
    });
    const p = page('https://dl-hum.spbstu.ru/mod/quiz/attempt.php?attempt=81',html);
    const d = p.w.document;
    let moving;
    for (const el of d.querySelectorAll('.drop,.draghome'))
      el.getBoundingClientRect = () => ({left:0,top:0,width:60,height:20});
    d.addEventListener('mousedown',e => {moving=e.target.closest('.unplaced');});
    d.addEventListener('mouseup',e => {
      if (!moving || !e.target.matches('.drop')) return;
      const n=e.target.className.match(/place(\d+)/)[1], c=moving.className.match(/choice(\d+)/)[1];
      d.querySelector('input.place'+n).value=c;
      moving.classList.remove('unplaced'); moving.classList.add('placed','inplace'+n); moving=null;
    });
    try {
      await until(() => p.root.querySelector('.status').textContent.includes('0 из 6'));
      assert.equal(calls,0);
      assert.equal(p.root.querySelector('.version').textContent,'ShareSync 1.0');
      p.root.querySelector('.ai').click();
      await until(() => p.root.querySelectorAll('.list details').length === 6);
      assert.deepEqual([...p.root.querySelectorAll('summary b')].map(el=>el.textContent),indices.map(i=>words[i]));
      assert.deepEqual([...d.querySelectorAll('input')].map(el=>el.value),Array(6).fill('0'));
      p.root.querySelector('.primary').click();
      await until(() => d.querySelector('input.place6').value === '5');
      assert.deepEqual([...d.querySelectorAll('input')].map(el=>el.value),indices.map(i=>String(i+1)));
      assert.equal(calls,1);
    } finally {p.w.close();}
  });
}

test('OpenEdu explicit AI click reports a provider error without leaking a key or losing database answers', async () => {
  const storage = {aiProvider:'Claude','ai:Claude':{key:'test-secret'},'poly:*':['https://polyvsp.ru/eco/']};
  let calls=0;
  const page = extension(storage, url => {
    if (url.includes('polyvsp')) return {ok:true,text:async()=>'<table><tr><td>What is the capital of France?</td><td>Paris</td></tr></table>'};
    calls++;
    return {ok:false,status:401,json:async()=>({message:'test-secret'})};
  });
  const p = page('https://courses.openedu.ru/problem',textField('a','What is the capital of France?'));
  try {
    await until(()=>p.root.querySelector('.list details'));
    p.root.querySelector('.ai').click();
    await until(()=>p.root.querySelector('.notes').textContent.includes('401'));
    assert.equal(calls,1);
    assert.doesNotMatch(p.root.textContent,/test-secret/);
    assert.equal(p.root.querySelector('summary b').textContent,'Paris');
  } finally {p.w.close();}
});

test('Gemini network diagnostics distinguish withheld access, failed transport and Google errors; retry clears the log', async () => {
  const key = 'my-sensitive-key';
  let granted = false, calls = 0;
  const page = extension({aiProvider:'Gemini','ai:Gemini':{key,model:'models/gemini-demo'}}, (url, req) => {
    calls++;
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-demo:streamGenerateContent');
    assert.equal(req.headers['x-goog-api-key'],key);
    if (calls === 1) throw new TypeError('Failed to fetch');
    if (calls === 2) return {ok:false,status:400,json:async()=>[{error:{
      code:400,status:'INVALID_ARGUMENT',message:'secret prompt and ' + key,details:[{reason:'API_KEY_INVALID'}]
    }}]};
    return ok(aiResponses.Gemini.format('{"answers":["Paris"]}'));
  }, {contains:async()=>granted});
  const p = page('https://courses.openedu.ru/problem',textField('a','The secret question'));
  const $ = s => p.root.querySelector(s);
  try {
    await until(()=>$('.status').textContent.includes('0 из 1'));
    $('.ai').click();
    await until(()=>$('.diagnostics pre').textContent.includes('отсутствует'));
    assert.equal(calls,0);
    granted=true;
    $('.ai').click();
    await until(()=>$('.diagnostics pre').textContent.includes('TypeError'));
    assert.match($('.notes').textContent,/не получил HTTP/);
    assert.doesNotMatch($('.diagnostics pre').textContent,/HTTP:|The secret question|my-sensitive-key/);
    $('.ai').click();
    await until(()=>$('.diagnostics pre').textContent.includes('API_KEY_INVALID'));
    assert.match($('.diagnostics pre').textContent,/HTTP: 400/);
    assert.doesNotMatch($('.diagnostics pre').textContent,/secret prompt|my-sensitive-key/);
    $('.ai').click();
    await until(()=>$('.list summary b')?.textContent === 'Paris');
    assert.equal($('.diagnostics').hidden,true);
    assert.equal(calls,3);
  } finally {p.w.close();}
});

test('checking a built-in model uses its metadata API and is restricted to extension settings', async () => {
  let calls = 0;
  const checks = [
    { provider: 'Gemini', model: 'models/gemini-demo', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-demo',
      keyHeader: 'x-goog-api-key', keyValue: 'my-key', response: { name: 'models/gemini-demo', supportedGenerationMethods: ['generateContent'] } },
    { provider: 'OpenAI', model: 'test-model', url: 'https://api.openai.com/v1/models/test-model',
      keyHeader: 'Authorization', keyValue: 'Bearer my-key', response: { id: 'test-model' } },
    { provider: 'Claude', model: 'test-model', url: 'https://api.anthropic.com/v1/models/test-model',
      keyHeader: 'x-api-key', keyValue: 'my-key', response: { id: 'test-model' } },
    { provider: 'DeepSeek', model: 'test-model', url: 'https://api.deepseek.com/models',
      keyHeader: 'Authorization', keyValue: 'Bearer my-key', response: { data: [{ id: 'test-model' }] } },
    { provider: 'DeepSeek', model: 'missing-model', url: 'https://api.deepseek.com/models',
      keyHeader: 'Authorization', keyValue: 'Bearer my-key', response: { data: [] }, unavailable: true }
  ];
  const page = extension({ aiProvider: 'Claude' }, (url, req) => {
    const expected = checks[calls];
    calls++;
    assert.equal(url, expected.url);
    assert.equal(req.method, 'GET');
    assert.equal(req.headers[expected.keyHeader], expected.keyValue);
    assert.equal(req.body,undefined);
    return ok(expected.response);
  });
  const options = page('chrome-extension://test/options.html?course=A','');
  const course = page('https://school.test/mod/quiz/attempt.php','',1);
  try {
    for (const { provider, model, unavailable } of checks) {
      const message = { channel: 'syncshare', op: 'check-ai', provider, settings: { model, key: 'my-key' } };
      assert.match((await course.w.browser.runtime.sendMessage(message)).error, /настройки/);
      const result = (await options.w.browser.runtime.sendMessage(message)).value;
      if (unavailable) assert.match(result.notice, /нет в списке/);
      else assert.ok(result.notice.includes(`Модель ${model.replace(/^models\//, '')} доступна`));
    }
    assert.equal(calls, checks.length);
  } finally {course.w.close(); options.w.close();}
});

test('checking a custom API uses a test prompt, supports no key and respects host access', async () => {
  let granted = false, calls = 0;
  const endpoint = 'http://localhost:11434/v1';
  const page = extension({}, (url, req) => {
    calls++;
    assert.equal(url, endpoint + '/chat/completions');
    assert.equal(req.method, 'POST');
    assert.equal(req.redirect, 'error');
    assert.equal(req.headers.Authorization, undefined);
    const body = JSON.parse(req.body);
    assert.equal(body.model, 'local-model');
    assert.deepEqual(body.messages, [{ role: 'user', content: 'Reply with OK.' }]);
    return ok({ choices: [{ message: { content: 'OK' } }] });
  }, { contains: async ({ origins }) => {
    assert.deepEqual(Array.from(origins), ['http://localhost/*']);
    return granted;
  } });
  const options = page('chrome-extension://test/options.html', '');
  const send = settings => options.w.browser.runtime.sendMessage({ channel: 'syncshare', op: 'check-ai', provider: 'Custom', settings });
  try {
    assert.match((await send({ model: 'local-model', endpoint: 'file:///tmp/api' })).error, /HTTPS/);
    assert.match((await send({ model: 'local-model', endpoint })).value.notice, /доступ/);
    assert.equal(calls, 0);
    granted = true;
    assert.match((await send({ model: 'local-model', endpoint })).value.notice, /Модель local-model доступна/);
    assert.equal(calls, 1);
  } finally { options.w.close(); }
});
