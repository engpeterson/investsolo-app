/* InvestSolo — dados na nuvem (Supabase).
 *
 * Obras, clientes, contas, finanças e usuários ficam numa tabela "app_state" do
 * Supabase (uma linha por lista). Ao entrar, o app baixa tudo para a memória; cada
 * alteração é gravada na nuvem em segundo plano. Se duas pessoas mexem ao mesmo
 * tempo, as listas são mescladas item a item (pelo id), então uma não apaga a
 * alteração da outra. A cada 20 s (e ao voltar para a janela) o app busca as
 * novidades dos outros computadores.
 */
const NUVEM_CHAVES = [
  STORAGE_KEYS.USERS,
  STORAGE_KEYS.CLIENTES,
  STORAGE_KEYS.OBRAS,
  STORAGE_KEYS.CONTAS_PAGAR,
  STORAGE_KEYS.FINANCAS_PESSOAIS,
  STORAGE_KEYS.FUNCIONARIOS_PONTO,
  STORAGE_KEYS.PONTO_LANCAMENTOS,
  STORAGE_KEYS.PONTO_PAGAMENTOS,
];

function clonar(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function igual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// Mescla a lista local com a da nuvem: aplica sobre a versão da nuvem só o que
// mudou localmente desde a última sincronização (itens novos, alterados e excluídos).
function mesclarListas(base, local, remoto) {
  const ehListaComId = (l) => Array.isArray(l) && l.every((x) => x && typeof x === 'object' && x.id);
  if (remoto == null) return local;
  if (!ehListaComId(local) || !ehListaComId(remoto) || !ehListaComId(base || [])) return local;
  const baseMap = new Map((base || []).map((x) => [x.id, x]));
  const localMap = new Map(local.map((x) => [x.id, x]));
  const alterados = new Map();
  local.forEach((x) => { const b = baseMap.get(x.id); if (!b || !igual(b, x)) alterados.set(x.id, x); });
  const excluidos = new Set([...baseMap.keys()].filter((id) => !localMap.has(id)));
  const resultado = [];
  const vistos = new Set();
  remoto.forEach((x) => {
    if (excluidos.has(x.id)) return;
    resultado.push(alterados.has(x.id) ? alterados.get(x.id) : x);
    vistos.add(x.id);
  });
  local.forEach((x) => { if (alterados.has(x.id) && !vistos.has(x.id)) resultado.push(x); });
  return resultado;
}

const Nuvem = {
  sb: null,
  cache: {},
  base: {},
  pendentes: new Set(),
  _timer: null,
  _salvando: false,
  _syncTimer: null,

  configurada() {
    return typeof NUVEM_CONFIG !== 'undefined' && /^https:\/\//.test(NUVEM_CONFIG.url) && NUVEM_CONFIG.chavePublica.length > 20;
  },

  init() {
    if (this.sb || !this.configurada()) return;
    // A sessão fica no sessionStorage: fechou a janela, precisa entrar de novo.
    this.sb = supabase.createClient(NUVEM_CONFIG.url, NUVEM_CONFIG.chavePublica, {
      auth: { storage: window.sessionStorage, storageKey: 'is_sb_sessao', persistSession: true, autoRefreshToken: true },
    });
  },

  async sessao() {
    if (!this.sb) return null;
    const { data } = await this.sb.auth.getSession();
    return data.session || null;
  },

  async entrar(email, senha) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password: senha });
    if (error) return { ok: false, msg: /Invalid login/i.test(error.message) ? 'E-mail ou senha incorretos.' : `Não foi possível entrar: ${error.message}` };
    return { ok: true, user: data.user };
  },

  async sair() {
    this.pararSync();
    try { await this.flush(); } catch (e) { /* ignora */ }
    if (this.sb) await this.sb.auth.signOut();
    this.cache = {}; this.base = {}; this.pendentes.clear();
  },

  // Cria o login de um novo usuário sem derrubar a sessão de quem está logado.
  async criarLogin(email, senha) {
    const tmp = supabase.createClient(NUVEM_CONFIG.url, NUVEM_CONFIG.chavePublica, {
      auth: { persistSession: false, autoRefreshToken: false, storageKey: 'is_sb_tmp' },
    });
    const { error } = await tmp.auth.signUp({ email, password: senha });
    if (error && !/already registered|already exists/i.test(error.message)) {
      return { ok: false, msg: /least 6|weak/i.test(error.message) ? 'A senha precisa ter pelo menos 6 caracteres.' : error.message };
    }
    return { ok: true, jaExistia: !!error };
  },

  async trocarMinhaSenha(senha) {
    const { error } = await this.sb.auth.updateUser({ password: senha });
    if (error) return { ok: false, msg: /least 6|weak/i.test(error.message) ? 'A senha precisa ter pelo menos 6 caracteres.' : error.message };
    return { ok: true };
  },

  async _baixar() {
    const { data, error } = await this.sb.from('app_state').select('key,value');
    if (error) throw error;
    const mapa = {};
    (data || []).forEach((l) => { mapa[l.key] = l.value; });
    return mapa;
  },

  async carregarTudo() {
    const mapa = await this._baixar();
    this.cache = {};
    this.base = {};
    Object.keys(mapa).forEach((k) => { this.cache[k] = mapa[k]; this.base[k] = clonar(mapa[k]); });
    return Object.keys(mapa).length;
  },

  tem(key) { return Object.prototype.hasOwnProperty.call(this.cache, key); },
  ler(key, fallback) { return this.tem(key) ? clonar(this.cache[key]) : fallback; },
  gravar(key, value) {
    this.cache[key] = clonar(value);
    this.pendentes.add(key);
    this._status('salvando');
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush().catch(() => {}), 600);
  },

  async flush() {
    if (this._salvando || !this.pendentes.size) return;
    this._salvando = true;
    let mudouPorOutros = false;
    try {
      const chaves = [...this.pendentes];
      this.pendentes.clear();
      const remoto = await this._baixarChaves(chaves).catch((e) => { chaves.forEach((k) => this.pendentes.add(k)); throw e; });
      const linhas = chaves.map((k) => {
        const mesclado = mesclarListas(this.base[k], this.cache[k], remoto[k]);
        if (!igual(mesclado, this.cache[k])) mudouPorOutros = true;
        return { key: k, value: mesclado, mesclado };
      });
      const usuario = (Auth.getCurrentUser() || {}).email || null;
      const { error } = await this.sb.from('app_state').upsert(
        linhas.map((l) => ({ key: l.key, value: l.value, updated_at: new Date().toISOString(), updated_by: usuario })),
      );
      if (error) { chaves.forEach((k) => this.pendentes.add(k)); throw error; }
      linhas.forEach((l) => {
        // Se algo foi alterado localmente durante o envio, mantém pendente.
        if (this.pendentes.has(l.key)) { this.base[l.key] = clonar(l.mesclado); return; }
        this.cache[l.key] = l.mesclado;
        this.base[l.key] = clonar(l.mesclado);
      });
      this._status(this.pendentes.size ? 'salvando' : 'ok');
    } catch (e) {
      console.warn('Falha ao salvar na nuvem', e);
      this._status('erro');
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this.flush().catch(() => {}), 10000);
      throw e;
    } finally {
      this._salvando = false;
    }
    if (this.pendentes.size) { clearTimeout(this._timer); this._timer = setTimeout(() => this.flush().catch(() => {}), 300); }
    if (mudouPorOutros) this._redesenhar();
  },

  async _baixarChaves(chaves) {
    const { data, error } = await this.sb.from('app_state').select('key,value').in('key', chaves);
    if (error) throw error;
    const mapa = {};
    (data || []).forEach((l) => { mapa[l.key] = l.value; });
    return mapa;
  },

  // Busca as alterações feitas em outros computadores.
  async atualizar() {
    if (this._salvando || this.pendentes.size || !this.sb) return;
    let mapa;
    try { mapa = await this._baixar(); } catch (e) { this._status('erro'); return; }
    if (this._salvando || this.pendentes.size) return;
    let mudou = false;
    Object.keys(mapa).forEach((k) => {
      if (!igual(mapa[k], this.cache[k])) { this.cache[k] = mapa[k]; this.base[k] = clonar(mapa[k]); mudou = true; }
    });
    this._status('ok');
    if (mudou) this._redesenhar();
  },

  _redesenhar() {
    const modalAberto = document.getElementById('modal-root')?.children.length;
    if (modalAberto) { this._redesenharDepois = true; return; }
    if (Auth.getCurrentUser() && typeof Views !== 'undefined') Views.refreshCurrent();
  },

  iniciarSync() {
    this.pararSync();
    this._syncTimer = setInterval(() => {
      if (this._redesenharDepois && !document.getElementById('modal-root')?.children.length) {
        this._redesenharDepois = false;
        Views.refreshCurrent();
      }
      if (!document.hidden) this.atualizar();
    }, 20000);
    window.addEventListener('focus', this._aoFocar = () => this.atualizar());
  },
  pararSync() {
    clearInterval(this._syncTimer);
    if (this._aoFocar) window.removeEventListener('focus', this._aoFocar);
  },

  _status(estado) {
    let elStatus = document.getElementById('nuvem-status');
    if (!elStatus) {
      elStatus = document.createElement('div');
      elStatus.id = 'nuvem-status';
      elStatus.className = 'nuvem-status';
      document.body.appendChild(elStatus);
    }
    const textos = { ok: '☁ Salvo na nuvem', salvando: '☁ Salvando…', erro: '⚠ Sem conexão — tentando de novo' };
    elStatus.textContent = textos[estado] || '';
    elStatus.dataset.estado = estado;
    elStatus.classList.toggle('hidden', !Auth.getCurrentUser());
  },

  // ---------- Anexos (Supabase Storage, bucket "anexos") ----------
  async anexoEnviar(id, blob) {
    const { error } = await this.sb.storage.from('anexos').upload(id, blob, { upsert: true, contentType: blob.type || 'application/octet-stream' });
    if (error) throw error;
  },
  async anexoBaixar(id) {
    const { data, error } = await this.sb.storage.from('anexos').download(id);
    if (error) return null;
    return data;
  },
  async anexoRemover(id) {
    const { error } = await this.sb.storage.from('anexos').remove([id]);
    if (error) console.warn('Falha removendo anexo da nuvem', id, error);
  },
};

// Primeira vez: a nuvem está vazia. Oferece enviar os dados que estão neste
// navegador (inclusive os anexos guardados no IndexedDB).
const MigracaoNuvem = {
  lerLocal() {
    const dados = {};
    NUVEM_CHAVES.forEach((k) => {
      try { const raw = localStorage.getItem(k); if (raw) dados[k] = JSON.parse(raw); } catch (e) { /* ignora */ }
    });
    return dados;
  },

  async executar(emailLogado) {
    const dados = this.lerLocal();
    const n = (k) => (Array.isArray(dados[k]) ? dados[k].length : 0);
    const temDados = n(STORAGE_KEYS.OBRAS) + n(STORAGE_KEYS.CLIENTES) + n(STORAGE_KEYS.CONTAS_PAGAR) + n(STORAGE_KEYS.FINANCAS_PESSOAIS) > 0;
    let enviar = false;
    if (temDados) {
      enviar = window.confirm(
        'A nuvem ainda está vazia.\n\nEnviar para a nuvem os dados que estão neste computador?\n\n'
        + `• ${n(STORAGE_KEYS.OBRAS)} obras\n• ${n(STORAGE_KEYS.CLIENTES)} clientes\n`
        + `• ${n(STORAGE_KEYS.CONTAS_PAGAR)} contas a pagar\n• ${n(STORAGE_KEYS.FINANCAS_PESSOAIS)} lançamentos pessoais\n`
        + `• ${n(STORAGE_KEYS.USERS)} usuários\n\n`
        + 'OK = enviar (recomendado no computador principal)\nCancelar = começar a nuvem vazia',
      );
    }
    const linhas = [];
    if (enviar) {
      const obras = dados[STORAGE_KEYS.OBRAS] || [];
      await this.enviarAnexos(obras);
      dados[STORAGE_KEYS.OBRAS] = obras;
      NUVEM_CHAVES.forEach((k) => { if (dados[k]) linhas.push({ key: k, value: dados[k] }); });
    }
    // Usuários: sem senhas (o login agora é do Supabase) e com quem está entrando como administrador.
    let users = (enviar ? dados[STORAGE_KEYS.USERS] : null) || [];
    users = users.map(({ senha, ...u }) => u);
    const eu = users.find((u) => (u.email || '').toLowerCase() === emailLogado.toLowerCase());
    if (eu) eu.perfil = 'Administrador';
    else {
      const nome = (window.prompt('Como seu nome deve aparecer no app?', nomeDoEmail(emailLogado)) || '').trim() || nomeDoEmail(emailLogado);
      users.unshift({ id: uid('usr'), nome, email: emailLogado, perfil: 'Administrador' });
    }
    const semUsers = linhas.filter((l) => l.key !== STORAGE_KEYS.USERS);
    semUsers.push({ key: STORAGE_KEYS.USERS, value: users });
    const agora = new Date().toISOString();
    // Usuários por último: enquanto a lista não existe, a regra de acesso deixa o primeiro login gravar.
    for (const l of semUsers.filter((x) => x.key !== STORAGE_KEYS.USERS)) {
      const { error } = await Nuvem.sb.from('app_state').upsert({ key: l.key, value: l.value, updated_at: agora, updated_by: emailLogado });
      if (error) throw error;
    }
    const { error } = await Nuvem.sb.from('app_state').upsert({ key: STORAGE_KEYS.USERS, value: users, updated_at: agora, updated_by: emailLogado });
    if (error) throw error;
    return enviar;
  },

  async enviarAnexos(obras) {
    let total = 0;
    for (const o of obras) {
      const novos = [];
      for (const a of (o.anexos || [])) {
        try {
          let blob = null;
          let meta = a;
          if (a.dataURL) {
            blob = await (await fetch(a.dataURL)).blob();
            meta = { id: uid('anx'), nome: a.nome, tipo: a.tipo || blob.type, tamanho: blob.size };
          } else if (a.id) {
            blob = await Anexos.obterLocal(a.id);
          }
          if (blob) { await Nuvem.anexoEnviar(meta.id, blob); total++; }
          novos.push(meta);
        } catch (e) {
          console.warn('Falha enviando anexo', a.nome, e);
          novos.push(a.dataURL ? { ...a, dataURL: undefined } : a);
        }
      }
      o.anexos = novos;
    }
    return total;
  },
};

function nomeDoEmail(email) {
  const p = (email || '').split('@')[0].replace(/[._-]+/g, ' ');
  return p.charAt(0).toUpperCase() + p.slice(1);
}
