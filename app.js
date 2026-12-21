(function () {
  'use strict';

  var listEl = document.getElementById('list');
  var emptyEl = document.getElementById('empty');
  var countEl = document.getElementById('count');
  var inputEl = document.getElementById('q');
  var clearEl = document.getElementById('clear');
  var disclosureEl = document.getElementById('disclosure');
  var appGuideEl = document.getElementById('appGuide');
  var updatedEl = document.getElementById('updated');

  var items = [];
  var latestNo = 0;

  function isSafeUrl(url) {
    try {
      var u = new URL(url);
      return u.protocol === 'https:' && (u.hostname === 'link.coupang.com' || u.hostname.slice(-11) === '.coupang.com');
    } catch (e) {
      return false;
    }
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function shortDate(iso) {
    if (!iso) return '';
    var p = String(iso).split('-');
    if (p.length < 3) return iso;
    return p[1].replace(/^0/, '') + '.' + p[2].replace(/^0/, '');
  }

  function svgArrow() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.4');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M9 5.5 15.5 12 9 18.5');
    svg.appendChild(path);
    return svg;
  }

  function buildCard(item, isMatch) {
    var li = document.createElement('li');
    var a = document.createElement('a');
    a.className = 'item' + (item.no === latestNo ? ' is-new' : '') + (isMatch ? ' is-match' : '');
    a.href = item.url;
    a.target = '_blank';
    a.rel = 'sponsored nofollow noopener';
    a.setAttribute('aria-label', '번호 ' + item.no + ' ' + item.name + ' — 쿠팡에서 열기');

    var noEl = document.createElement('span');
    noEl.className = 'no';
    noEl.textContent = pad2(item.no);
    a.appendChild(noEl);

    var body = document.createElement('span');
    body.className = 'body';

    var nameRow = document.createElement('span');
    nameRow.className = 'name-row';
    var name = document.createElement('span');
    name.className = 'name';
    name.textContent = item.name;
    nameRow.appendChild(name);
    if (item.no === latestNo) {
      var tagNew = document.createElement('span');
      tagNew.className = 'tag-new';
      tagNew.textContent = 'NEW';
      nameRow.appendChild(tagNew);
    }
    body.appendChild(nameRow);

    if (item.fullName && item.fullName !== item.name) {
      var full = document.createElement('span');
      full.className = 'full';
      full.textContent = item.fullName;
      body.appendChild(full);
    }

    if (item.note) {
      var note = document.createElement('span');
      note.className = 'note';
      note.textContent = item.note;
      if (item.noteSource) {
        var src = document.createElement('span');
        src.className = 'note-src';
        src.textContent = ' (' + item.noteSource + ')';
        note.appendChild(src);
      }
      body.appendChild(note);
    }

    var meta = document.createElement('span');
    meta.className = 'meta';
    var metaText = document.createElement('span');
    metaText.textContent = item.publishedAt ? shortDate(item.publishedAt) + ' 게시' : '쿠팡 파트너스 링크';
    meta.appendChild(metaText);
    if (item.tag && item.tag !== item.name) {
      meta.appendChild(makeDot());
      var tag = document.createElement('span');
      tag.textContent = item.tag;
      meta.appendChild(tag);
    }
    body.appendChild(meta);

    a.appendChild(body);
    var go = document.createElement('span');
    go.className = 'go';
    go.appendChild(svgArrow());
    a.appendChild(go);

    li.appendChild(a);
    return li;
  }

  function makeDot() {
    var d = document.createElement('span');
    d.className = 'meta-dot';
    return d;
  }

  function normalize(v) {
    return String(v || '').trim().toLowerCase().replace(/^#/, '').replace(/번$/, '').replace(/^0+(?=\d)/, '');
  }

  function filterItems(rawQuery) {
    var q = normalize(rawQuery);
    if (!q) return { list: items, exactNo: 0 };
    var exactNo = 0;
    var filtered = items.filter(function (it) {
      var sNo = String(it.no);
      if (q === sNo) { exactNo = it.no; return true; }
      return (it.name || '').toLowerCase().indexOf(q) !== -1 ||
        (it.fullName || '').toLowerCase().indexOf(q) !== -1 ||
        (it.tag || '').toLowerCase().indexOf(q) !== -1 ||
        (it.note || '').toLowerCase().indexOf(q) !== -1;
    });
    if (exactNo) {
      filtered = items.filter(function (it) { return it.no === exactNo; });
    }
    return { list: filtered, exactNo: exactNo };
  }

  function render() {
    var raw = inputEl.value;
    var res = filterItems(raw);
    listEl.textContent = '';
    res.list.forEach(function (it) {
      listEl.appendChild(buildCard(it, it.no === res.exactNo));
    });
    var hasQuery = normalize(raw).length > 0;
    emptyEl.hidden = !(hasQuery && res.list.length === 0);
    clearEl.hidden = !hasQuery;

    if (!hasQuery) {
      countEl.textContent = '총 ' + items.length + '개 · 번호를 누르면 쿠팡으로 이동해요';
    } else if (res.exactNo) {
      countEl.textContent = '번호 ' + pad2(res.exactNo) + '을 찾았어요 · 카드를 누르면 쿠팡으로 이동해요';
    } else if (res.list.length) {
      countEl.textContent = res.list.length + '개를 찾았어요 · 번호를 누르면 쿠팡으로 이동해요';
    } else {
      countEl.textContent = '찾는 번호가 없어요';
    }
  }

  function init(data) {
    items = (data.items || []).filter(function (it) {
      return it && typeof it.no === 'number' && isSafeUrl(it.url);
    }).sort(function (a, b) { return b.no - a.no; });
    latestNo = items.reduce(function (m, it) { return Math.max(m, it.no); }, 0);

    if (data.disclosure) disclosureEl.textContent = data.disclosure;
    if (data.appGuide) appGuideEl.textContent = data.appGuide;
    if (data.updated) updatedEl.textContent = data.updated;

    render();
    inputEl.addEventListener('input', render);
    clearEl.addEventListener('click', function () {
      inputEl.value = '';
      render();
      inputEl.focus();
    });
  }

  fetch('items.json', { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('items.json ' + r.status); return r.json(); })
    .then(init)
    .catch(function () {
      countEl.textContent = '목록을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.';
    });
})();
