/* Sincronização pela conta Google no site e no celular.
   Guarda o mesmo arquivo <app>-sync.json da sincronização por pasta, na área privada do app no Google Drive,
   ou na pasta "Pepsi Doidão Workspace" quando ela está ligada no Workspace (veja o bloco PDW abaixo).
   A mescla continua sendo a do próprio app: aqui fica só o transporte (ler e gravar o arquivo) e a conexão.
   A conexão pode vir do Pepsi Doidão Workspace, que entrega o mesmo token a todos os apps. */
(function () {
  'use strict';
  /* ---------- Pasta visível no Google Drive (Pepsi Doidão Workspace) ----------
     Ligado no Workspace (opção "Pasta visível no Drive"), os dados ficam em "Meu Drive / Pepsi Doidão Workspace / <app>-sync.json",
     onde você (e o Claude) conseguem ver. Antes ficavam escondidos na área privada do app.
     - Na primeira vez, o arquivo da área privada é COPIADO para a pasta. O original nunca é apagado: vira cópia de segurança.
     - Se a conexão ainda não tem a permissão nova, tudo continua como antes, na área privada.
     - "<app>-claude.json", na mesma pasta, é a caixa de entrada do Claude: o app só lê e mescla do jeito de sempre; nunca apaga.
     O mesmo bloco está em todos os apps; mudou aqui, mude nos outros. */
  const PDW = (function () {
    const FOLDER = 'Pepsi Doidão Workspace', FM = 'application/vnd.google-apps.folder';
    const KEY = 'pdw-on', BASE = 'https://www.googleapis.com/auth/drive.appdata';
    // Desligado por padrão: quem não ligar no Workspace continua exatamente como antes (só a área privada, mesma permissão).
    const isOn = () => { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
    const scopes = () => isOn() ? ['drive.appdata', 'drive.file', 'drive.readonly'].map(s => 'https://www.googleapis.com/auth/' + s).join(' ') : BASE;
    // cada modo do Workspace (Pessoal, Trabalho, Estudo) tem os seus arquivos; veja modo.js
    const fname = n => (typeof window !== 'undefined' && window.WSModo) ? window.WSModo.fileName(n) : n;
    const noScope = e => /insufficient.*scope|insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test((e && e.message) || '');
    const lock = (name, fn) => (typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request) ? navigator.locks.request(name, fn) : fn();
    async function list(gfetch, q, order) {
      const r = await gfetch('drive/v3/files?q=' + encodeURIComponent(q) + '&orderBy=' + encodeURIComponent(order || 'createdTime') + '&pageSize=100&fields=files(id,name,modifiedTime)');
      return r.ok ? ((await r.json()).files || []) : [];
    }
    async function privateId(gfetch, name) {
      const r = await gfetch('drive/v3/files?spaces=appDataFolder&q=' + encodeURIComponent("name='" + name + "'") + '&fields=files(id)');
      const j = r.ok ? await r.json() : {};
      return (j.files && j.files[0] && j.files[0].id) || null;
    }
    async function create(gfetch, name, parent, body, type) {
      name = fname(name);
      const meta = { name, parents: [parent] };
      if (parent !== 'appDataFolder') meta.appProperties = { pdw: name };
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
      form.append('file', new Blob([body], { type: type || 'application/json' }));
      return (await (await gfetch('upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', body: form })).json()).id;
    }
    // A pasta é achada pela marca que só este cliente OAuth enxerga, então uma pasta com o mesmo nome criada por outra pessoa não confunde.
    function folder(gfetch) {
      return lock('pdw-pasta', async () => {
        const f = (await list(gfetch, "appProperties has { key='pdw' and value='pasta' } and trashed=false"))[0];
        if (f) return f.id;
        const r = await gfetch('drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER, mimeType: FM, appProperties: { pdw: 'pasta' } }) });
        return (await r.json()).id;
      });
    }
    /* Onde está <name>. Devolve { id, parent, where }: id null = ainda não existe (crie com PDW.create em parent).
       where 'private' = conexão antiga, sem a permissão nova: segue na área privada. */
    async function locate(gfetch, name) {
      name = fname(name);
      if (!isOn()) return { id: await privateId(gfetch, name), parent: 'appDataFolder', where: 'private' };
      let dir;
      try { dir = await folder(gfetch); }
      catch (e) { if (!noScope(e)) throw e; return { id: await privateId(gfetch, name), parent: 'appDataFolder', where: 'private' }; }
      return lock('pdw-' + name, async () => {
        const f = (await list(gfetch, "appProperties has { key='pdw' and value='" + name + "' } and '" + dir + "' in parents and trashed=false"))[0];
        if (f) return { id: f.id, parent: dir, where: 'visible' };
        // Migração: copia o conteúdo da área privada. Se a leitura falhar, gfetch lança erro e nada é criado.
        const old = await privateId(gfetch, name);
        if (old) {
          const r = await gfetch('drive/v3/files/' + old + '?alt=media');
          if (r.ok) { const body = await r.text(); if (body.trim()) return { id: await create(gfetch, name, dir, body), parent: dir, where: 'visible', migrated: true }; }
        }
        return { id: null, parent: dir, where: 'visible' };
      });
    }
    /* Caixa de entrada do Claude (<app>-claude.json). Só devolve algo quando mudou desde a última vez que este aparelho aplicou.
       Sem a permissão de leitura ampla, a busca volta vazia e nada acontece. */
    async function inbox(gfetch, app, dir) {
      if (!isOn() || !dir || dir === 'appDataFolder') return null;
      const name = fname(app + '-claude.json'), key = 'pdw-inbox-' + name;
      try {
        const f = (await list(gfetch, "name='" + name + "' and '" + dir + "' in parents and trashed=false", 'modifiedTime desc'))[0];
        if (!f) return null;
        let seen = ''; try { seen = localStorage.getItem(key) || ''; } catch (e) {}
        if (seen === f.id + '@' + f.modifiedTime) return null;
        const r = await gfetch('drive/v3/files/' + f.id + '?alt=media');
        if (!r.ok) return null;
        return { text: await r.text(), key, mark: f.id + '@' + f.modifiedTime };
      } catch (e) { console.warn('Caixa do Claude:', e); return null; }
    }
    function done(ib) { if (ib) try { localStorage.setItem(ib.key, ib.mark); } catch (e) {} }
    function parse(ib) { try { return ib ? JSON.parse(ib.text) : null; } catch (e) { console.warn('Caixa do Claude inválida:', e); return null; } }
    return { FOLDER, KEY, isOn, scopes, locate, create, inbox, done, parse, list, noScope };
  })();
  var sc = document.currentScript, APP = sc && sc.dataset.app;
  if (!APP) return;
  var NAME = APP + '-sync.json', TOK = APP + '-g', SET = APP + '-gset';
  var GAPI = 'https://www.googleapis.com/';
  var web = location.protocol === 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var g = { token: '', exp: 0, file: null, dir: null, where: '', ib: null, ibDone: null, error: '', last: 0 }, msg = '', gisP = null;
  var opt = { h: 'label', btn: 'btn ghost sm', pri: 'btn sm' };

  function ls(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function set() { var s = ls(SET); return s && typeof s === 'object' ? s : {}; }
  function saveSet(s) { try { localStorage.setItem(SET, JSON.stringify(s)); } catch (e) {} }
  function loadTok() {
    var t = ls(TOK);
    if (t && t.token && t.exp > Date.now() + 60000) { if (t.token !== g.token) { g.token = t.token; g.exp = t.exp; g.file = null; g.where = ''; } }
    else if (!t) { g.token = ''; g.exp = 0; }
  }
  function tokOk() { loadTok(); return !!(g.token && g.exp > Date.now()); }
  function on() { var s = set(); return !!(web && !s.off && s.gClient && tokOk()); }
  function esc(v) { return String(v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function hm(t) { return new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }
  function fire() { if (api.onChange) try { api.onChange(); } catch (e) { console.warn(e); } }

  async function gfetch(path, o) {
    o = o || {};
    var r = await fetch(GAPI + path, Object.assign({}, o, { headers: Object.assign({ Authorization: 'Bearer ' + g.token }, o.headers) }));
    if (r.status === 401) { g.token = ''; g.exp = 0; try { localStorage.removeItem(TOK); } catch (e) {} throw new Error('a sessão do Google expirou; reconecte em Ajustes'); }
    if (!r.ok && r.status !== 404) { var m = 'o Google respondeu ' + r.status; try { m = (await r.json()).error.message || m; } catch (e) {} throw new Error(m); }
    return r;
  }
  function reply(status, text) { return { ok: true, status: status, text: function () { return Promise.resolve(text); }, json: function () { return Promise.resolve(text ? JSON.parse(text) : null); } }; }
  /* Mesma forma de api('sync'): sem argumento lê o arquivo; com { method: 'POST', body } grava.
     Caixa de entrada do Claude: quando ela muda, a leitura seguinte devolve o conteúdo dela no lugar do arquivo.
     O app mescla do jeito de sempre (só acrescenta ou atualiza o que for mais recente) e grava o resultado no arquivo normal. */
  async function io(o) {
    try {
      if (g.ibDone) { PDW.done(g.ibDone); g.ibDone = null; }
      if (!g.file || g.where === 'private') { var at = await PDW.locate(gfetch, NAME); g.file = at.id; g.dir = at.parent; g.where = at.where; }
      var out;
      if (o && o.method === 'POST') {
        if (g.file) {
          var p = await gfetch('upload/drive/v3/files/' + g.file + '?uploadType=media', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: o.body });
          if (p.status === 404) { g.file = null; return io(o); }
        } else g.file = await PDW.create(gfetch, NAME, g.dir || 'appDataFolder', o.body);
        out = reply(200, '');
      } else if (g.ib) {
        out = reply(200, g.ib.text); g.ibDone = g.ib; g.ib = null;
      } else {
        if (!g.file) out = reply(204, '');
        else {
          var r = await gfetch('drive/v3/files/' + g.file + '?alt=media');
          if (r.status === 404) { g.file = null; out = reply(204, ''); } else out = reply(200, await r.text());
        }
        var ib = await PDW.inbox(gfetch, APP, g.dir);
        if (ib) { g.ib = ib; setTimeout(fire, 1500); }
      }
      g.error = ''; g.last = Date.now(); refresh();
      return out;
    } catch (e) { g.error = e.message || 'falha ao falar com o Google'; refresh(); throw e; }
  }

  function gis() {
    return gisP || (gisP = new Promise(function (res, rej) {
      if (window.google && google.accounts) return res();
      var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client';
      s.onload = res; s.onerror = function () { gisP = null; rej(new Error('Sem acesso ao Google. Verifique a internet.')); };
      document.head.appendChild(s);
    }));
  }
  /* Abre a janela do Google; precisa partir de um clique. */
  async function connect(client) {
    await gis();
    var s = set();
    var tok = await new Promise(function (res, rej) {
      google.accounts.oauth2.initTokenClient({
        client_id: client, scope: PDW.scopes(),
        callback: function (r) { r.error ? rej(new Error(r.error_description || r.error)) : res(r); },
        error_callback: function (e) { rej(new Error(e.type === 'popup_closed' ? 'A janela do Google foi fechada.' : e.type === 'popup_failed_to_open' ? 'O navegador bloqueou a janela do Google.' : (e.message || 'Falha na autorização.'))); }
      }).requestAccessToken({ prompt: s.gWas ? '' : 'consent' });
    });
    g.token = tok.access_token; g.exp = Date.now() + (tok.expires_in - 90) * 1000; g.file = null; g.error = '';
    try { localStorage.setItem(TOK, JSON.stringify({ token: g.token, exp: g.exp })); } catch (e) {}
    s = set(); s.gClient = client; s.gWas = true; s.off = false; saveSet(s);
  }
  /* Desliga só neste app; o token é compartilhado com os outros, então não é revogado. */
  function off() { var s = set(); s.off = true; saveSet(s); g.error = ''; refresh(); }

  function row(h) { return '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">' + h + '</div>'; }
  function inner() {
    var s = set(), H = opt.h, t = tokOk(), out = '<' + H + '>Sincronização com o Google Drive</' + H + '>';
    if (on()) {
      out += '<p style="margin:0 0 6px">Ativa pela conta Google' + (g.error ? ' · <span class="err">' + esc(g.error) + '</span>' : g.last ? ' · última vez às ' + hm(g.last) : '') + '</p>';
      out += row('<button class="' + opt.btn + '" data-gs="now">Sincronizar agora</button><button class="' + opt.btn + '" data-gs="off">Desativar</button>');
    } else {
      out += '<p style="margin:0 0 6px">' + (s.off && t ? 'Desativada neste app.' : s.gWas ? 'A sessão do Google expirou. Reconecte para voltar a sincronizar.' : 'Conecte a conta Google para ter os mesmos dados no site e no celular.') + '</p>';
      out += row('<input data-gs="client" value="' + esc(s.gClient || '') + '" placeholder="ID do cliente OAuth (….apps.googleusercontent.com)" autocomplete="off" spellcheck="false" aria-label="ID do cliente OAuth do Google" style="flex:1 1 240px;min-width:0">' +
        '<button class="' + opt.pri + '" data-gs="on">' + (t && s.gClient ? 'Ativar' : s.gWas ? 'Reconectar' : 'Conectar conta Google') + '</button>');
      if (msg) out += '<p class="err" style="margin:6px 0 0">' + esc(msg) + '</p>';
    }
    return out + '<p class="muted">O arquivo ' + NAME + (PDW.isOn() && g.where === 'visible' ? ' fica na pasta “' + PDW.FOLDER + '” do seu Google Drive.' : ' fica na área privada do app no seu Google Drive' + (PDW.isOn() ? ' até você reconectar a conta (depois vai para a pasta “' + PDW.FOLDER + '”).' : '.')) + ' Conectando pelo Pepsi Doidão Workspace, todos os apps recebem a mesma conexão.</p>';
  }
  function html(o) { if (o) opt = o; return '<div data-gsync>' + inner() + '</div>'; }
  function refresh() {
    var list = document.querySelectorAll('[data-gsync]');
    for (var i = 0; i < list.length; i++) { if (list[i].contains(document.activeElement) && document.activeElement.tagName === 'INPUT') continue; list[i].innerHTML = inner(); }
  }

  document.addEventListener('click', async function (e) {
    var b = e.target.closest && e.target.closest('button[data-gs]');
    if (!b) return;
    var k = b.dataset.gs, box = b.closest('[data-gsync]');
    if (k === 'off') return off();
    if (k === 'now') return fire();
    var inp = box && box.querySelector('[data-gs="client"]'), client = inp ? inp.value.trim() : '';
    msg = '';
    if (!client) { msg = 'Informe o ID do cliente OAuth (o mesmo dos outros apps).'; return refresh(); }
    b.disabled = true;
    try {
      var s = set();
      if (tokOk() && s.gClient === client) { s.off = false; saveSet(s); } else await connect(client);
      refresh(); fire();
    } catch (err) { msg = err.message || 'Falha na conexão.'; b.disabled = false; refresh(); }
  });
  /* O Workspace (ou outra aba) entregou ou retirou a conexão. */
  addEventListener('storage', function (e) {
    if (e.key !== TOK && e.key !== SET) return;
    var was = g.token; loadTok(); refresh();
    if (on() && g.token !== was) fire();
  });

  var api = window.GSyncLib = { web: web, on: on, io: io, html: html, off: off, onChange: null, name: NAME };
})();
