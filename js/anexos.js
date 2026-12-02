/* InvestSolo — Armazenamento de anexos (PDFs e fotos): nuvem (Supabase Storage) ou IndexedDB do navegador.
 *
 * O localStorage tem limite de ~5 MB para o app inteiro; guardar PDFs/fotos dentro
 * das obras o enchia rapidamente (erro "exceeded the quota"). Os arquivos agora ficam
 * no IndexedDB (centenas de MB) e a obra guarda só os metadados: {id, nome, tipo, tamanho}.
 * Anexos antigos (com "dataURL" dentro da obra) são migrados automaticamente na abertura.
 */
const Anexos = {
  _dbPromise: null,
  _urls: new Map(),

  _abrir() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB indisponível neste navegador')); return; }
      const req = indexedDB.open('investsolo_anexos', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('arquivos');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Falha ao abrir o armazenamento de anexos'));
    });
    this._dbPromise.catch(() => { this._dbPromise = null; });
    return this._dbPromise;
  },

  async _tx(modo, fn) {
    const db = await this._abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('arquivos', modo);
      const req = fn(tx.objectStore('arquivos'));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error || new Error('Falha ao gravar o anexo'));
      tx.onabort = () => reject(tx.error || new Error('Falha ao gravar o anexo (espaço insuficiente?)'));
    });
  },

  // Com a nuvem ligada, os arquivos vão para o Supabase Storage (aparecem em qualquer
  // computador). O IndexedDB fica só para ler anexos antigos na migração.
  salvar(id, blob) {
    if (Nuvem.sb) return Nuvem.anexoEnviar(id, blob);
    return this._tx('readwrite', (s) => s.put(blob, id));
  },
  async obter(id) {
    if (Nuvem.sb) return (await Nuvem.anexoBaixar(id)) || (await this.obterLocal(id).catch(() => null));
    return this.obterLocal(id);
  },
  async obterLocal(id) { return (await this._tx('readonly', (s) => s.get(id))) || null; },
  async remover(id) {
    const url = this._urls.get(id);
    if (url) { URL.revokeObjectURL(url); this._urls.delete(id); }
    if (Nuvem.sb) { await Nuvem.anexoRemover(id); return; }
    try { await this._tx('readwrite', (s) => s.delete(id)); } catch (e) { console.warn('Falha removendo anexo', id, e); }
  },

  // Cria um anexo a partir de um File e devolve os metadados que vão dentro da obra.
  async criarDeArquivo(file) {
    const id = uid('anx');
    await this.salvar(id, file);
    return { id, nome: file.name, tipo: file.type || 'application/octet-stream', tamanho: file.size };
  },

  // URL utilizável em <img>/<a> para um anexo (novo, no IndexedDB, ou antigo com dataURL).
  async urlDe(anexo) {
    if (anexo.dataURL) return anexo.dataURL;
    if (this._urls.has(anexo.id)) return this._urls.get(anexo.id);
    const blob = await this.obter(anexo.id);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    this._urls.set(anexo.id, url);
    return url;
  },

  // Abre o anexo numa nova aba (PDF/imagem) ou, se o navegador bloquear, baixa o arquivo.
  async abrir(anexo) {
    const aba = window.open('', '_blank');
    const url = await this.urlDe(anexo);
    if (!url) {
      if (aba) aba.close();
      toast('Arquivo do anexo não encontrado.', 'error');
      return;
    }
    if (aba) { aba.location.href = url; return; }
    const a = document.createElement('a');
    a.href = url; a.download = anexo.nome; document.body.appendChild(a); a.click(); a.remove();
  },

  // Move para o IndexedDB os anexos antigos que estavam dentro do localStorage,
  // liberando o espaço. Retorna quantos foram migrados.
  async migrarLegados() {
    const obras = DB.getObras();
    const pendentes = [];
    obras.forEach((o) => (o.anexos || []).forEach((a, i) => { if (a.dataURL) pendentes.push({ obraId: o.id, idx: i, a }); }));
    if (!pendentes.length) return 0;
    try { await this._abrir(); } catch (e) { console.warn('Migração de anexos adiada:', e); return 0; }

    const feitos = new Map(); // `${obraId}|${idx}|${nome}` -> metadados
    for (const p of pendentes) {
      try {
        const blob = await (await fetch(p.a.dataURL)).blob();
        const id = uid('anx');
        await this.salvar(id, blob);
        feitos.set(`${p.obraId}|${p.idx}|${p.a.nome}`, { id, nome: p.a.nome, tipo: p.a.tipo || blob.type, tamanho: blob.size });
      } catch (e) {
        console.warn('Falha migrando anexo', p.a.nome, e);
      }
    }
    if (!feitos.size) return 0;
    // Relê as obras (podem ter mudado durante a migração) e troca só os anexos migrados.
    const atuais = DB.getObras();
    atuais.forEach((o) => {
      o.anexos = (o.anexos || []).map((a, i) => feitos.get(`${o.id}|${i}|${a.nome}`) || a);
    });
    DB.saveObras(atuais);
    return feitos.size;
  },
};
