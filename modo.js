/* Modos do Pepsi Doidão Workspace: Pessoal, Trabalho e Estudo.
   Os mesmos apps, com dados separados em cada modo, como três contas.
   Este arquivo roda antes de tudo em cada app e no Workspace e separa o que fica guardado no navegador:
   - Pessoal (o padrão) usa os nomes de sempre, então os dados que já existiam continuam aqui.
   - Trabalho e Estudo usam nomes com o modo junto: chaves "m~trabalho~…" no localStorage e bancos "nome~trabalho" no IndexedDB.
   - Ficam iguais em todos os modos: a escolha do modo, a conexão Google (…-g, …-gset), a opção da pasta (pdw-on) e as preferências do Workspace (workspace-…).
   - Na sincronização, cada modo tem o seu arquivo: kanban-sync.json (Pessoal), kanban-trabalho-sync.json, kanban-estudo-sync.json (veja PDW.modeName).
   O mesmo arquivo está em todos os apps; mudou aqui, mude nos outros. */
(function () {
  'use strict';
  if (window.WSModo) return;
  var MODES = ['pessoal', 'trabalho', 'estudo'], KEY = 'ws-modo';
  var S = window.Storage && Storage.prototype, idb = window.indexedDB;
  if (!S) return;
  var get = S.getItem, set = S.setItem, del = S.removeItem, key = S.key, clear = S.clear;
  var lsLen = Object.getOwnPropertyDescriptor(S, 'length');
  var ls; try { ls = window.localStorage; } catch (e) { ls = null; }
  var idbOpen0 = idb && idb.open, idbDrop0 = idb && idb.deleteDatabase, idbList0 = idb && idb.databases;
  var raw = ls ? get.call(ls, KEY) : null;
  var mode = MODES.indexOf(raw) > 0 ? raw : 'pessoal';
  var pre = mode === 'pessoal' ? '' : 'm~' + mode + '~';
  function shared(k) { k = String(k); return k === KEY || k === 'pdw-on' || /-g$/.test(k) || /-gset$/.test(k) || /^workspace-/.test(k); }
  function map(k) { return pre && !shared(k) ? pre + k : String(k); }
  function mine(k) { return pre ? k.indexOf(pre) === 0 || shared(k) : !/^m~/.test(k); }

  if (ls && pre) {
    S.getItem = function (k) { return this === ls ? get.call(this, map(k)) : get.call(this, k); };
    S.setItem = function (k, v) { return this === ls ? set.call(this, map(k), v) : set.call(this, k, v); };
    S.removeItem = function (k) { return this === ls ? del.call(this, map(k)) : del.call(this, k); };
  }
  if (ls) {
    // listar e limpar só enxergam o modo atual (e o que é comum a todos)
    function keys() { var out = [], n = lsLen.get.call(ls); for (var i = 0; i < n; i++) { var k = key.call(ls, i); if (mine(k)) out.push(pre && k.indexOf(pre) === 0 ? k.slice(pre.length) : k); } return out; }
    S.key = function (i) { return this === ls ? (keys()[i] === undefined ? null : keys()[i]) : key.call(this, i); };
    Object.defineProperty(S, 'length', { configurable: true, get: function () { return this === ls ? keys().length : lsLen.get.call(this); } });
    S.clear = function () {
      if (this !== ls) return clear.call(this);
      var all = [], n = lsLen.get.call(ls), i;
      for (i = 0; i < n; i++) all.push(key.call(ls, i));
      all.forEach(function (k) { if (pre ? k.indexOf(pre) === 0 : !/^m~/.test(k) && k !== KEY) del.call(ls, k); });
    };
  }
  if (idb && pre) {
    var open = idb.open, drop = idb.deleteDatabase, dbs = idb.databases;
    var suf = '~' + mode, dn = function (n) { return String(n) + suf; };
    idb.open = function (n, v) { return v === undefined ? open.call(idb, dn(n)) : open.call(idb, dn(n), v); };
    idb.deleteDatabase = function (n) { return drop.call(idb, dn(n)); };
    if (dbs) idb.databases = function () { return dbs.call(idb).then(function (l) { return l.filter(function (d) { return d.name && d.name.slice(-suf.length) === suf; }).map(function (d) { return { name: d.name.slice(0, -suf.length), version: d.version }; }); }); };
  } else if (idb && idb.databases) {
    var dbs0 = idb.databases;
    idb.databases = function () { return dbs0.call(idb).then(function (l) { return l.filter(function (d) { return !/~(trabalho|estudo)$/.test(d.name || ''); }); }); };
  }

  /* Trocou de modo em outra aba ou no Workspace: recarrega para abrir os dados do modo novo. */
  addEventListener('storage', function (e) { if (e.key === KEY && (MODES.indexOf(e.newValue) > 0 ? e.newValue : 'pessoal') !== mode) location.reload(); });

  window.WSModo = {
    MODES: MODES, KEY: KEY, mode: mode,
    label: { pessoal: 'Pessoal', trabalho: 'Trabalho', estudo: 'Estudo' }[mode],
    /* "kanban-sync.json" -> "kanban-trabalho-sync.json"; "kanban-claude.json" -> "kanban-trabalho-claude.json". O do Workspace é um só. */
    fileName: function (name) { name = String(name); if (mode === 'pessoal' || /^workspace-/.test(name) || name.indexOf('-' + mode + '-') > 0) return name; return name.replace(/-(sync|claude)\.json$/, '-' + mode + '-$1.json'); },
    set: function (m) { if (MODES.indexOf(m) < 0) return; if (ls) { if (m === 'pessoal') del.call(ls, KEY); else set.call(ls, KEY, m); } },
    /* Para a migração entre modos (no Workspace): nomes e acesso sem a separação automática. */
    shared: shared,
    lsName: function (k, m) { return m === 'pessoal' || shared(k) ? String(k) : 'm~' + m + '~' + k; },
    idbName: function (n, m) { return m === 'pessoal' ? String(n) : n + '~' + m; },
    fileFor: function (name, m) { name = String(name); return m === 'pessoal' || /^workspace-/.test(name) ? name : name.replace(/-(sync|claude)\.json$/, '-' + m + '-$1.json'); },
    raw: {
      get: function (k) { return get.call(ls, k); }, set: function (k, v) { return set.call(ls, k, v); }, del: function (k) { return del.call(ls, k); },
      keys: function () { var out = [], n = lsLen.get.call(ls); for (var i = 0; i < n; i++) out.push(key.call(ls, i)); return out; },
      open: function (n, v) { return v === undefined ? idbOpen0.call(idb, n) : idbOpen0.call(idb, n, v); },
      drop: function (n) { return idbDrop0.call(idb, n); },
      list: function () { return idbList0 ? idbList0.call(idb) : Promise.resolve(null); }
    }
  };
  try { document.documentElement.dataset.wsModo = mode; } catch (e) {}
})();
