// Shared display for published examples and in-memory live results.
(() => {
  'use strict';
  const ko = document.documentElement.lang === 'ko';
  const tr = (kr, en) => ko ? kr : en;
  const $ = id => document.getElementById(id);
  const examples = window.ICD_EXAMPLES || [];
  const live = !!$('input-panel');
  const tabs = ['codes', 'items', 'excluded'];
  const labels = Object.fromEntries(tabs.map(k => [k, $('tab-' + k).textContent]));
  const tags = {
    negated: tr('부정', 'negated'), uncertain: tr('불확실', 'uncertain'),
    history: tr('과거력', 'history'), family_history: tr('가족력', 'family history')
  };
  let ex, active, view, decisions, added, expanded, missingOnly;
  const el = (tag, cls = '', text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function btn(cls, text, action, label) {
    const n = el('button', cls, text);
    n.type = 'button';
    if (label) n.setAttribute('aria-label', label);
    n.addEventListener('click', action);
    return n;
  }
  const action = (cls, text, code, cb) => btn('btn ' + cls, text, cb, text + ' ' + code);
  const chip = (text, kind = '') => el('span', 'chip ' + kind, text);
  const item = id => ex.items.find(i => i.id === id);
  const excluded = code => ex.excluded_codes.find(c => c.code === code);
  const listed = code => ex.codes.find(c => c.code === code) || added.get(code);
  const current = () => [...ex.codes, ...added.values()];
  const verified = () => ['applied', 'simulated'].includes(ex.verification.status);
  const decision = code => decisions.get(code) || 'pending';
  const missing = it => !ex.codes.some(c => (c.item_ids || []).includes(it.id));
  const count = (n, kr, en) => ko ? kr + ' ' + n + '개' : n + ' ' + en + (n === 1 ? '' : 's');
  const slowMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

  // Never store a live note, its codes, or its review state in the browser.
  const storageKey = () => 'icd-review:' + ex.id + (verified() ? ':verified' : '');
  function save() {
    if (live) return;
    try {
      const selections = [...added.values()].map(c => ({code: c.code, item_ids: c.item_ids}));
      localStorage.setItem(storageKey(), JSON.stringify({
        decisions: Object.fromEntries(decisions), added: selections
      }));
    } catch (_) { /* Review also works with storage disabled. */ }
  }
  function load() {
    if (live) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()) || '{}');
      for (const a of saved.added || []) {
        const it = item((a.item_ids || [])[0]);
        const c = excluded(a.code) || (it && it.candidates.find(x => x.code === a.code));
        if (c && !listed(a.code)) added.set(a.code, addition(c, it));
      }
      for (const [code, d] of Object.entries(saved.decisions || {})) {
        if (listed(code) && ['accepted', 'rejected'].includes(d)) decisions.set(code, d);
      }
    } catch (_) { added.clear(); decisions.clear(); }
  }
  function blank() {
    active = null;
    missingOnly = false;
    decisions = new Map();
    expanded = new Set();
    added = new Map();
    clearCopy();
  }
  function clearCopy() {
    $('copy-status').textContent = '';
    $('copy-fallback').hidden = true;
    $('copy-fallback').value = '';
  }
  function clear() {
    ex = null;
    blank();
    for (const id of ['note-title', 'note-source', 'note-body', 'counts', 'foot', ...tabs.map(t => 'view-' + t)]) {
      $(id).replaceChildren();
    }
    $('mock-banner').hidden = true;
    if (live) {
      try { localStorage.removeItem('icd-review:live'); } catch (_) {}
    }
  }
  // Collapse punctuation variants only at the same source location. A second
  // occurrence elsewhere in the note must remain independently navigable.
  function visibleEvidence(quotes = []) {
    const seen = new Map();
    for (const ev of quotes || []) {
      const text = ev.quote.trim().replace(/\s+/gu, ' ').replace(/[.,;:!?。！？]+$/u, '');
      const positions = ev.spans?.length ? ev.spans : [ev];
      if (!text || !ev.linked || positions.some(p => !Number.isInteger(p.start))) {
        seen.set(ev, ev);
        continue;
      }
      const key = JSON.stringify([text, positions.map(p => p.start).sort((a,b) => a-b)]);
      const previous = seen.get(key);
      if (!previous || previous.quote.length < ev.quote.length) seen.set(key, ev);
    }
    return Array.from(seen.values());
  }
  function show(source, pipeline) {
    blank();
    ex = {...source, excluded_codes: source.excluded_codes || [],
      verification: source.verification || {status: 'not_run'}, pipeline: source.pipeline || pipeline};
    load();
    $('note-title').textContent = ex.title || tr('노트', 'Note');
    $('note-source').textContent = ex.source?.label || '';
    $('mock-banner').hidden = ex.output_kind !== 'mock';
    $('mock-banner').textContent = tr('가상 기록과 예시 점수로 검토 기능을 연습하는 화면입니다. 실제 모델 실행 결과가 아닙니다.',
      'Fictional note and illustrative scores for practice. No model was run.');
    const foot = $('foot');
    foot.replaceChildren();
    if (ex.source?.citation) {
      foot.append(tr('노트 출처  ', 'Note source  ') + ex.source.citation + ' ');
      if (/^https?:\/\//.test(ex.source.url)) {
        const link = el('a', '', ex.source.url);
        link.href = ex.source.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        foot.append(link);
      }
    }
    if (ex.catalog) foot.append((foot.textContent ? ' · ' : '') + tr('코드명  ', 'Code titles  ') + ex.catalog);
    renderStages();
    renderNote();
    setView('codes');
    renderReview();
  }

  function renderStages() {
    const v = ex.verification, generated = [...ex.codes, ...ex.excluded_codes];
    const quotes = ex.items.flatMap(it => visibleEvidence(it.evidence));
    const linked = quotes.filter(ev => ev.linked).length;
    const n = generated.filter(c => c.item_ids?.length).length;
    const distinct = new Set(ex.items.flatMap(it => (it.candidates || []).map(c => c.code))).size;
    const rows = [];
    if (ex.pipeline !== 'G') {
      rows.push([tr('개념 추출', 'Concept extraction'), count(ex.items.length, '개념', 'concept'),
        tr('인용 ' + quotes.length + '개 중 ' + linked + '개 원문 연결', linked + ' of ' + quotes.length + ' quotes located')],
        [tr('후보 검색', 'Candidate retrieval'), count(ex.candidate_count || 0, '후보', 'candidate'),
          tr('개념별 목록에 고유 코드 ' + distinct + '개', distinct + ' distinct codes in concept lists')]);
    }
    rows.push([tr('코드 생성', 'Code generation'), count(generated.length, '생성 코드', 'generated code'),
      tr('개념에 연결된 코드 ' + n + '개', n + ' linked to a concept')]);
    if (verified()) {
      const hint = tr('기준 ', 'Cutoff ') + v.threshold.toFixed(2)
        + (v.unscored ? tr(' · 미채점 유지 ', ' · unscored and kept ') + v.unscored : '');
      rows.push([tr('검증', 'Verification') + (v.status === 'simulated' ? tr(' · 모의', ' · simulated') : ''),
        tr('유지 ' + ex.codes.length + ' · 제외 ' + ex.excluded_codes.length,
           ex.codes.length + ' kept · ' + ex.excluded_codes.length + ' excluded'), hint]);
    } else {
      rows[rows.length - 1][2] += ex.beforeVerification ? tr(' · 검증 전', ' · Before verification') : tr(' · 검증 미실행', ' · Verification not run');
    }
    const box = $('stages');
    box.replaceChildren();
    rows.forEach(([name, main, sub], i) => {
      const row = el('li', 'stage');
      row.append(el('span', 'stage-name', tr((i+1) + '단계 · ', 'Step ' + (i+1) + ' · ') + name),
                 el('span', 'stage-main', main), el('span', 'stage-sub', sub));
      box.append(row);
    });
  }

  function setView(key) {
    view = key;
    for (const k of tabs) {
      const tab = $('tab-' + k);
      tab.hidden = k === 'excluded' && !verified();
      tab.setAttribute('aria-selected', String(k === key));
      tab.tabIndex = k === key ? 0 : -1;
      $('view-' + k).hidden = k !== key;
    }
  }
  function go(key) {
    if (key === 'items') missingOnly = true;
    active = null;
    setView(key);
    renderReview();
    $('tab-' + key).focus();
  }
  function renderNote() {
    const node = $('note-body');
    node.replaceChildren();
    // Python supplies Unicode code-point offsets, while JS slice uses UTF-16 units.
    const chars = Array.from(ex.note);
    const spans = [];
    function include(ref, evidence) {
      for (const ev of evidence || []) {
        if (!ev.linked) continue;
        for (const {start, end} of ev.spans || [ev]) {
          if (start >= 0 && end > start && end <= chars.length) spans.push({start, end, ref});
        }
      }
    }
    ex.items.forEach(it => include('item:' + it.id, it.evidence));
    ex.codes.forEach(c => include('code:' + c.code, c.evidence));
    ex.excluded_codes.forEach(c => include('excluded:' + c.code, c.evidence));
    const cuts = [...new Set([0, chars.length, ...spans.flatMap(sp => [sp.start, sp.end])])].sort((a,b) => a-b);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i-1], b = cuts[i];
      const refs = [...new Set(spans.filter(sp => sp.start <= a && sp.end >= b).map(sp => sp.ref))];
      const text = chars.slice(a, b).join('');
      if (!refs.length) { node.append(text); continue; }
      const mark = el('mark', 'ev', text);
      mark.dataset.start = a;
      mark.dataset.refs = refs.join(' ');
      mark.tabIndex = 0;
      mark.setAttribute('role', 'button');
      mark.addEventListener('click', () => openMark(refs));
      mark.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMark(refs); }
      });
      node.append(mark);
    }
  }
  function openMark(refs) {
    const ref = refs.find(r => r.startsWith('code:')) || refs.find(r => r.startsWith('excluded:')) || refs[0];
    const [kind] = ref.split(':');
    if (missingOnly) { missingOnly = false; renderItems(); }
    setView(kind === 'code' ? 'codes' : kind === 'excluded' ? 'excluded' : 'items');
    activate(ref, false);
    const card = [...$('view-' + view).querySelectorAll('[data-card]')].find(n => n.dataset.card === ref);
    if (card) {
      card.querySelector('.card-head').focus({preventScroll: true});
      card.scrollIntoView({block: 'nearest', behavior: slowMotion()});
    }
  }
  function paint() {
    const refs = new Set([active]);
    if (active && !active.startsWith('item:')) {
      const code = active.split(':')[1];
      const c = listed(code) || excluded(code);
      for (const id of c?.item_ids || []) refs.add('item:' + id);
      if (excluded(code)) refs.add('excluded:' + code);
    }
    $('note-body').querySelectorAll('mark').forEach(m => {
      const on = m.dataset.refs.split(' ').some(r => refs.has(r));
      m.classList.toggle('on', on);
      m.classList.toggle('dim', !!active && !on);
    });
    document.querySelectorAll('[data-card]').forEach(c => c.classList.toggle('active', c.dataset.card === active));
  }
  function activate(ref, scroll = true, start) {
    active = scroll && start == null && active === ref ? null : ref;
    paint();
    if (!active || !scroll) return;
    const marks = [...$('note-body').querySelectorAll('mark.on')];
    const target = marks.find(m => start == null || Number(m.dataset.start) >= start) || marks[0];
    if (target) target.scrollIntoView({block: 'center', behavior: slowMotion()});
  }
  function cardHead(card, ref, id, title, badge) {
    card.dataset.card = ref;
    const head = btn('card-head', '', () => activate(ref));
    head.append(el('span', 'code', id), el('span', 'code-title', title));
    if (badge) head.append(badge);
    card.append(head);
  }
  function evidence(card, quotes) {
    if (!quotes?.length) {
      card.append(el('p', 'meta', tr('연결된 인용이 없습니다. 원문을 직접 확인하세요.', 'No linked quotation. Check the note directly.')));
      return;
    }
    const list = el('div', 'quotes');
    for (const ev of visibleEvidence(quotes)) {
      const line = ev.linked ? btn('quote', '', () => activate(card.dataset.card, true, ev.start)) : el('div', 'quote unlinked');
      line.append(el('span', 'quote-text', '“' + ev.quote + '”'),
        chip(ev.linked ? tr('원문 연결', 'Located') : tr('미연결', 'Not located'), ev.linked ? '' : 'warn'));
      list.append(line);
    }
    card.append(list);
  }

  // The original proposals stay immutable so reviewers can always undo an addition.
  function addition(candidate, it) {
    return excluded(candidate.code) || {
      code: candidate.code, title: candidate.title, item_ids: [it.id], evidence: it.evidence
    };
  }
  function change() {
    clearCopy();
    save();
    renderReview();
  }
  function add(candidate, it, replace) {
    if (listed(candidate.code)) return;
    added.set(candidate.code, addition(candidate, it));
    decisions.set(candidate.code, 'accepted');
    if (replace) decisions.set(replace, 'rejected');
    change();
  }
  function remove(code) {
    added.delete(code);
    expanded.delete(code);
    decisions.delete(code);
    if (active === 'code:' + code) active = null;
    change();
  }
  function candidates(it, replace) {
    const list = el('ul', 'cand-list');
    for (const c of it.candidates || []) {
      const present = listed(c.code);
      const li = el('li', 'cand' + (present ? ' picked' : ''));
      const title = el('span', 'ctitle', c.title);
      if (excluded(c.code)) title.append(' ', chip(tr('검증 제외', 'Excluded by verifier'), 'warn'));
      li.append(el('span', 'rank', c.rank), el('span', 'ccode', c.code), title);
      if (present) {
        li.append(chip(c.code === replace ? tr('현재 코드', 'This code') : tr('목록에 있음', 'In list')));
      } else {
        const box = el('span', 'actions');
        const label = excluded(c.code) ? tr('복원 후 수락', 'Restore & accept') : tr('추가', 'Add');
        box.append(action('add', label, c.code, () => add(c, it)));
        if (replace) box.append(action('replace', tr('교체', 'Replace'), c.code, () => add(c, it, replace)));
        li.append(box);
      }
      list.append(li);
    }
    return list;
  }
  function scoreText(c) {
    if (!Number.isFinite(c.verifier_score)) return tr('미채점 · 원 제안 유지', 'Unscored · retained');
    const cutoff = ex.verification.threshold;
    // Show additional decimals for scores near the boundary.
    const score = c.verifier_score;
    const value = Math.abs(score - cutoff) < 0.0005 ? String(score) : score.toFixed(3);
    return tr('유지 점수 ', 'Retention score ') + value + (score < cutoff ? ' < ' : ' ≥ ') + cutoff.toFixed(2);
  }
  function cardFor(c, isExcluded = false) {
    const code = c.code;
    const isAdded = added.has(code);
    const wasExcluded = !!excluded(code);
    const d = decision(code);
    const card = el('article', 'card' + (isExcluded ? ' exclusion' : ' ' + d));
    let origin = tr('제안', 'Suggested');
    if (isAdded) origin = wasExcluded ? tr('복원됨', 'Restored') : tr('직접 추가', 'Added');
    else if (isExcluded) origin = tr('검증 제외', 'Excluded');
    cardHead(card, (isExcluded ? 'excluded:' : 'code:') + code, code, c.title,
      chip(origin, isAdded ? 'ok' : isExcluded ? 'warn' : ''));
    const related = (c.item_ids || []).map(item).filter(Boolean);
    if (related.length) card.append(el('p', 'meta', related.map(it => it.concept).join(' · ')));
    if (verified() && (!isAdded || wasExcluded)) {
      card.append(el('p', 'score', scoreText(c)));
    }
    evidence(card, c.evidence);
    const actions = el('div', 'actions');
    card.append(actions);
    if (isExcluded) {
      const label = isAdded ? tr('복원 취소', 'Undo restore') : tr('복원 후 수락', 'Restore & accept');
      actions.append(action('restore-btn ' + (isAdded ? '' : 'primary'), label, code,
        () => isAdded ? remove(code) : add(c)));
      return card;
    }
    for (const [decisionKey, cls, label] of [
      ['accepted', 'accept', tr('수락', 'Accept')], ['rejected', 'reject', tr('거절', 'Reject')]
    ]) {
      const b = action(cls, label, code, () => {
        if (d === decisionKey) decisions.delete(code);
        else decisions.set(code, decisionKey);
        change();
      });
      b.setAttribute('aria-pressed', String(d === decisionKey));
      actions.append(b);
    }
    const others = related.filter(it => it.candidates?.some(other => other.code !== code));
    if (others.length) {
      const open = expanded.has(code);
      const toggle = action('link alternatives', open ? tr('후보 닫기', 'Hide candidates') : tr('다른 후보', 'Other candidates'), code, () => {
        if (open) expanded.delete(code); else expanded.add(code);
        renderReview();
      });
      toggle.setAttribute('aria-expanded', String(open));
      actions.append(toggle);
      if (open) {
        const box = el('div', 'alts');
        others.forEach(it => box.append(el('p', 'alts-title', it.concept + ' · ' + it.query), candidates(it, code)));
        card.append(box);
      }
    }
    if (isAdded) actions.append(action('link remove', tr('목록에서 빼기', 'Remove'), code, () => remove(code)));
    return card;
  }
  function renderCodes() {
    const node = $('view-codes');
    node.replaceChildren();
    const n = ex.items.filter(missing).length;
    const quick = el('div', 'quick');
    if (n) quick.append(btn('review-link', tr('제안 없는 개념 ' + n + '개', 'Without suggestions · ' + n), () => go('items')));
    if (ex.excluded_codes.length) {
      quick.append(btn('review-link warn', tr('검증 제외 ' + ex.excluded_codes.length + '개', 'Excluded · ' + ex.excluded_codes.length), () => go('excluded')));
    }
    if (quick.childElementCount) node.append(quick);
    if (!current().length) node.append(el('p', 'meta', tr('남은 제안이 없습니다.', 'No suggestions remain.')));
    for (const c of current()) node.append(cardFor(c));
    const list = $('view-excluded');
    list.replaceChildren();
    if (verified()) {
      list.append(el('p', 'meta', ex.excluded_codes.length
        ? tr('기준 미만으로 제외된 원래 제안입니다. 근거를 확인한 뒤 필요한 코드만 복원하세요.',
          'These proposals scored below the cutoff. Check the evidence before restoring a code.')
        : tr('검증기가 제외한 코드가 없습니다.', 'No proposals were excluded.')));
      for (const c of ex.excluded_codes) list.append(cardFor(c, true));
    }
  }
  function renderItems() {
    const list = $('view-items');
    list.replaceChildren();
    if (!ex.items.length) {
      list.append(el('p', 'meta', tr('추출한 개념이 없습니다.', 'No extracted concepts.')));
      return;
    }
    const n = ex.items.filter(missing).length;
    const filter = el('label', 'missing-filter');
    const check = el('input');
    check.type = 'checkbox';
    check.id = 'missing-only';
    check.checked = missingOnly;
    check.addEventListener('change', () => {
      missingOnly = check.checked;
      active = null;
      renderItems();
      paint();
      $('missing-only').focus({preventScroll: true});
    });
    filter.append(check, tr('처음에 제안이 없던 개념만', 'Without an initial suggestion'), chip(n));
    list.append(filter);
    if (missingOnly && !n) list.append(el('p', 'meta', tr('모든 개념에 제안이 있습니다.', 'All concepts have suggestions.')));
    for (const it of ex.items) {
      const noCard = missing(it);
      if (missingOnly && !noCard) continue;
      const card = el('article', 'card');
      const edited = [...added.values()].some(c => c.item_ids?.includes(it.id));
      const badge = edited ? chip(tr('직접 추가', 'Added'), 'ok') : noCard ? chip(tr('제안 없음', 'No suggestion'), 'warn') : null;
      cardHead(card, 'item:' + it.id, it.id, it.concept, badge);
      const meta = el('p', 'meta', tr('검색어  ', 'Query  '));
      meta.append(el('b', '', it.query));
      for (const tag of it.tags || []) meta.append(' ', chip(tags[tag] || tag, 'warn'));
      card.append(meta);
      evidence(card, it.evidence);
      if (it.candidates?.length) {
        const box = el('div', 'alts');
        box.append(el('p', 'alts-title', tr('후보 · 문서 내 순위', 'Candidates · rank in note')), candidates(it));
        card.append(box);
      } else card.append(el('p', 'meta', tr('연결된 후보가 없습니다.', 'No linked candidates.')));
      list.append(card);
    }
  }
  function renderReview() {
    const focused = document.activeElement;
    const parent = focused?.closest('[data-card]');
    const totals = {accepted: 0, rejected: 0, pending: 0};
    current().forEach(c => totals[decision(c.code)]++);
    $('counts').replaceChildren(chip(tr('수락 ', 'Accepted ') + totals.accepted, 'ok'),
      chip(tr('거절 ', 'Rejected ') + totals.rejected, 'no'),
      chip(tr('미검토 ', 'Unreviewed ') + totals.pending));
    const counts = [current().length, ex.items.length, ex.excluded_codes.length];
    tabs.forEach((key, i) => $('tab-' + key).replaceChildren(labels[key], el('span', 'tab-count', counts[i])));
    renderCodes();
    renderItems();
    paint();
    if (parent) {
      const sameCard = [...document.querySelectorAll('[data-card]')].find(c => c.dataset.card === parent.dataset.card);
      const sameBtn = sameCard && [...sameCard.querySelectorAll('button')].find(b =>
        b.getAttribute('aria-label') === focused.getAttribute('aria-label') || (b.classList.contains('restore-btn') && focused.classList.contains('restore-btn')));
      (sameBtn || sameCard?.querySelector('.card-head') || $('tab-' + view)).focus({preventScroll: true});
    }
  }
  async function copy() {
    clearCopy();
    const text = current().filter(c => decision(c.code) === 'accepted').map(c => c.code + '\t' + c.title).join('\n');
    const status = $('copy-status');
    if (!text) { status.textContent = tr('수락한 코드가 없습니다.', 'No accepted codes.'); return; }
    const source = ex;
    try {
      await navigator.clipboard.writeText(text);
      if (source === ex) status.textContent = tr('수락한 코드를 복사했습니다.', 'Accepted codes copied.');
    } catch (_) {
      if (source !== ex) return;
      const output = $('copy-fallback');
      output.hidden = false;
      output.value = text;
      output.focus();
      output.select();
      status.textContent = tr('아래 목록을 복사하세요.', 'Copy the list below.');
    }
  }
  for (const key of tabs) {
    const tab = $('tab-' + key);
    tab.addEventListener('click', () => setView(key));
    tab.addEventListener('keydown', e => {
      const keys = tabs.filter(k => !$('tab-' + k).hidden);
      const n = keys.length, i = keys.indexOf(key);
      const j = {Home: 0, End: n-1, ArrowRight: (i+1)%n, ArrowLeft: (i+n-1)%n}[e.key];
      if (j == null) return;
      e.preventDefault();
      setView(keys[j]);
      $('tab-' + view).focus();
    });
  }
  $('copy-btn').addEventListener('click', copy);
  $('reset-btn').addEventListener('click', () => {
    blank();
    setView('codes');
    change();
  });
  if (live) {
    window.ICD_REVIEW = {show, clear};
  } else {
    const controls = $('example-verification');
    const detail = $('example-detail');
    const results = new Map();
    const jobs = new Map();
    let selected, after = true;

    function verifiedExample(source, payload) {
      const {threshold, scores} = payload;
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw Error();
      const codes = [], excluded_codes = [];
      let unscored = 0;
      for (const card of source.codes) {
        const value = scores[card.code];
        if (value === null) unscored++;
        else if (!Number.isFinite(value) || value < 0 || value > 1) throw Error();
        const out = value !== null && value < threshold ? excluded_codes : codes;
        out.push({...card, verifier_score: value});
      }
      return {...source, codes, excluded_codes, pipeline: 'E-R-G-V',
        verification: {status: 'applied', threshold, generated: source.codes.length,
          retained: codes.length, excluded: excluded_codes.length, unscored}};
    }

    // Only the digest of a published example travels to the local server.
    // The server chooses the original cards. No pasted text or review decisions are sent.
    async function verify(source) {
      if (jobs.has(source) || results.has(source)) return;
      jobs.set(source, tr('검증 대기 중', 'Waiting for verifier'));
      updateControls();
      const local = location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname);
      let base = local ? location.origin : 'http://127.0.0.1:8765';
      let token;
      try {
        const custom = localStorage.getItem('icdDemo.apiBase');
        if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(custom)) base = custom;
        token = localStorage.getItem('icdDemo.token');
      } catch (_) {}
      async function request(path, body) {
        const headers = {};
        if (token) headers.Authorization = 'Bearer ' + token;
        if (body) headers['Content-Type'] = 'application/json';
        const res = await fetch(base + path, {
          method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body),
          cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'
        });
        if (!res.ok) throw Error();
        return res.json();
      }
      try {
        const start = await request('/api/verify-example', {note_sha256: source.source.note_sha256});
        if (!start.job_id) throw Error();
        for (;;) {
          const data = await request('/api/jobs/' + encodeURIComponent(start.job_id));
          if (data.status === 'done') {
            results.set(source, verifiedExample(source, data.result));
            jobs.delete(source);
            if (selected === source) { after = true; display(); }
            break;
          }
          if (!['queued', 'running'].includes(data.status)) throw Error();
          if (data.info?.generated) {
            jobs.set(source, tr('검증 중 ', 'Verifying ') + data.info.processed + '/' + data.info.generated);
            if (selected === source) updateControls();
          }
          await new Promise(resolve => setTimeout(resolve, 1200));
        }
      } catch (_) {
        jobs.delete(source);
        if (selected === source) {
          updateControls();
          detail.textContent = tr('검증 결과를 받지 못했습니다. 로컬 서버의 ERGV 설정과 연결을 확인하세요.',
            'Verification unavailable. Check your local ERGV server and connection.');
        }
      }
    }
    function updateControls() {
      controls.replaceChildren();
      detail.textContent = '';
      if (results.has(selected)) {
        for (const [enabled, label] of [[false, tr('검증 전', 'Before verification')], [true, tr('검증 후', 'After verification')]]) {
          const b = btn('ex-btn', label, () => { if (after !== enabled) { after = enabled; display(); } });
          b.setAttribute('aria-pressed', String(after === enabled));
          controls.append(b);
        }
        const v = results.get(selected).verification;
        if (v.status === 'simulated') {
          detail.textContent = tr('검증 제외 탭에서 코드를 복원하거나 복원을 취소해 보세요.',
            'Open Excluded by verifier to restore a code or undo a restoration.');
          return;
        }
        detail.textContent = tr('기존 제안 ' + v.generated + '개 중 ' + v.excluded + '개 제외 · 검증 전후의 검토 내역은 따로 저장됩니다.',
          v.excluded + ' of ' + v.generated + ' original suggestions excluded · Review choices are separate for each view.');
      } else if (selected.source?.note_sha256 && !selected.verification) {
        const b = btn('btn', tr('기존 제안 검증', 'Verify suggestions'), () => verify(selected));
        b.disabled = jobs.has(selected);
        controls.append(b);
        detail.textContent = jobs.get(selected) || tr('로컬 검증 서버 연결 필요 · 추출과 검색은 다시 실행하지 않습니다.',
          'Requires the local verifier. Reuses the original extraction and retrieval.');
      }
    }
    function display() {
      updateControls();
      const result = results.get(selected);
      show(result ? (after ? result : {...selected, beforeVerification: true}) : selected);
    }
    // A self-contained, fictional walkthrough. Scores illustrate the controls
    // and never come from a patient record, an experiment, or an API call.
    function walkthrough() {
      const note = [
        'REASON FOR VISIT',
        'Right knee pain after a long walk. No injury was reported.',
        '',
        'ASSESSMENT',
        'The knee symptoms are improving. The patient also reports seasonal nasal congestion.',
        'Allergic rhinitis was reviewed today.',
        '',
        'PLAN',
        'Reassess knee pain at the next visit. Continue the current allergy care plan.'
      ].join('\n');
      const concept = (id, name, query, quote, options) => {
        const start = note.indexOf(quote);
        return {id, concept: name, query, tags: [],
          evidence: [{quote, linked: true, start, end: start + quote.length}],
          candidates: options.map(([code, title, rank]) => ({code, title, rank}))};
      };
      const items = [
        concept('Q1', 'Right knee pain', 'pain in right knee', 'Right knee pain', [
          ['M25.561', 'Pain in right knee', 1], ['M25.562', 'Pain in left knee', 3],
          ['M25.569', 'Pain in unspecified knee', 4]]),
        concept('Q2', 'Allergic rhinitis', 'allergic rhinitis', 'Allergic rhinitis was reviewed today.', [
          ['J30.9', 'Allergic rhinitis, unspecified', 2], ['J30.2', 'Other seasonal allergic rhinitis', 5]])
      ];
      const original = {id: 'guided-review-v1', title: tr('검토 연습용 가상 기록', 'Fictional visit for review'),
        note, items, candidate_count: 5, output_kind: 'mock', pipeline: 'E-R-G',
        codes: items.map(it => ({...it.candidates[0], item_ids: [it.id], evidence: it.evidence}))};
      const demo = verifiedExample(original, {threshold: 0.2, scores: {'M25.561': 0.88, 'J30.9': 0.01}});
      demo.verification.status = 'simulated';
      results.set(original, demo);
      return original;
    }
    // Keep the published examples, their indices and the local verification
    // flow intact. The walkthrough also works without a connected server.
    if (!window.ICD_EXAMPLE_SCORES) {
      const guide = walkthrough();
      const b = btn('ex-btn', tr('검토 연습', 'Walkthrough'), () => {
        selected = guide;
        after = true;
        for (const other of $('example-buttons').children) other.setAttribute('aria-pressed', String(b === other));
        display();
        $('note-body').scrollTop = 0;
      });
      b.dataset.walkthrough = 'true';
      $('example-buttons').append(b);
    }
    examples.forEach((data, i) => {
      const cached = window.ICD_EXAMPLE_SCORES?.[data.source?.note_sha256];
      if (cached) results.set(data, verifiedExample(data, cached));
      const b = btn('ex-btn', tr('예시 ', 'Example ') + (i+1), () => {
        selected = data;
        after = true;
        for (const other of $('example-buttons').children) other.setAttribute('aria-pressed', String(b === other));
        display();
        $('note-body').scrollTop = 0;
      });
      b.dataset.example = i;
      $('example-buttons').append(b);
    });
    if (examples.length) $('example-buttons').firstElementChild.click();
  }
})();
