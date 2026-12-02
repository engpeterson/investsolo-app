/* InvestSolo — utilitários gerais */

function el(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) e.setAttribute(k, v);
  });
  (Array.isArray(children) ? children : [children]).forEach(c => {
    if (c === null || c === undefined) return;
    e.append(c instanceof Node ? c : document.createTextNode(c));
  });
  return e;
}

function toast(msg, tipo = 'info') {
  const wrap = document.getElementById('toast-wrap');
  const t = el('div', { class: `toast toast-${tipo}` }, msg);
  wrap.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 3200);
}

function confirmDialog(msg) {
  return window.confirm(msg);
}

function iniciais(nome) {
  return (nome || '?').split(' ').filter(Boolean).slice(0, 2).map(s => s[0].toUpperCase()).join('');
}

function debounce(fn, ms = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function waLink(numero, texto) {
  const n = (numero || '').replace(/\D/g, '');
  return `https://wa.me/${n}?text=${encodeURIComponent(texto || '')}`;
}

function diasEntre(isoA, isoB) {
  const a = new Date(isoA + 'T00:00:00');
  const b = new Date(isoB + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

// Mostra a data de execução como período (início – término) quando a obra dura
// mais de um dia, ou só a data única quando é serviço de um dia só.
function formatPeriodoExecucao(obra) {
  const inicio = obra.dataExecucao;
  const fim = obra.dataTerminoExecucao || obra.dataExecucao;
  if (!inicio) return '—';
  if (!fim || fim === inicio) return formatDateBR(inicio);
  return `${formatDateBR(inicio)} – ${formatDateBR(fim)}`;
}

// ---- Dias de trabalho: sábado e domingo dependem da configuração da Agenda (padrão: ambos liberados) ----
const DIAS_SEMANA_NOMES = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

function nomeDiaSemana(iso) {
  return DIAS_SEMANA_NOMES[new Date(iso + 'T00:00:00').getDay()];
}

function diaBloqueadoParaObra(iso, cfg) {
  const dow = new Date(iso + 'T00:00:00').getDay(); // 0 = domingo, 6 = sábado
  if (dow === 0 && !(cfg && cfg.trabalhaDomingo)) return true;
  if (dow === 6 && !(cfg && cfg.trabalhaSabado)) return true;
  return false;
}

// Varre todo o período (início até término, inclusive) e retorna a primeira
// data bloqueada encontrada, ou null se o período inteiro for válido.
function primeiroDiaBloqueadoNoPeriodo(inicioISO, fimISO, cfg) {
  let atual = inicioISO;
  let guarda = 0;
  while (atual <= fimISO && guarda < 3660) {
    if (diaBloqueadoParaObra(atual, cfg)) return atual;
    atual = addDaysISO(atual, 1);
    guarda++;
  }
  return null;
}

// ---- Dias de trabalho obra a obra ----
// Cada obra pode ter suas próprias opções "trabalha sábado/domingo". Obras sem a
// opção salva (antigas) seguem o padrão geral configurado na Agenda.
function configDiasDaObra(obra) {
  const geral = DB.getConfigAgenda();
  return {
    trabalhaSabado: typeof obra?.trabalhaSabado === 'boolean' ? obra.trabalhaSabado : geral.trabalhaSabado,
    trabalhaDomingo: typeof obra?.trabalhaDomingo === 'boolean' ? obra.trabalhaDomingo : geral.trabalhaDomingo,
  };
}

// Divide o período da obra em trechos de dias seguidos de trabalho (ex.: uma obra de
// seg a seg que não trabalha no domingo vira dois trechos). Usado para desenhar na
// Agenda a barra só nos dias em que a equipe realmente está na obra.
function trechosDeTrabalhoDaObra(obra) {
  const inicio = obra.dataExecucao;
  const fim = obra.dataTerminoExecucao || obra.dataExecucao;
  if (!inicio) return [];
  const cfg = configDiasDaObra(obra);
  const trechos = [];
  let atual = inicio;
  let abertoDesde = null;
  let ultimo = null;
  let guarda = 0;
  while (atual <= fim && guarda < 3660) {
    if (!diaBloqueadoParaObra(atual, cfg)) {
      if (!abertoDesde) abertoDesde = atual;
      ultimo = atual;
    } else if (abertoDesde) {
      trechos.push({ inicio: abertoDesde, fim: ultimo });
      abertoDesde = null;
    }
    atual = addDaysISO(atual, 1);
    guarda++;
  }
  if (abertoDesde) trechos.push({ inicio: abertoDesde, fim: ultimo });
  // Obra cujo período só tem dias não trabalhados (dado antigo): mostra o 1º dia mesmo assim.
  if (!trechos.length) trechos.push({ inicio, fim: inicio });
  return trechos;
}

// O período de uma obra pode atravessar um fim de semana em que ela não trabalha (a
// barra na Agenda apenas é interrompida), mas o primeiro e o último dia precisam ser
// dias de trabalho. Retorna a primeira dessas duas datas que estiver bloqueada, ou null.
function extremoBloqueadoDoPeriodo(inicioISO, fimISO, cfg) {
  if (diaBloqueadoParaObra(inicioISO, cfg)) return inicioISO;
  if (diaBloqueadoParaObra(fimISO, cfg)) return fimISO;
  return null;
}

function obraTrabalhaNoDia(obra, iso) {
  const fim = obra.dataTerminoExecucao || obra.dataExecucao;
  if (!obra.dataExecucao || iso < obra.dataExecucao || iso > fim) return false;
  return !diaBloqueadoParaObra(iso, configDiasDaObra(obra));
}

// ---- Contas a pagar: status derivado (pendente / atrasado / pago) ----
function statusContaInfo(conta) {
  if (conta.status === 'pago') return { chave: 'pago', label: 'Pago', cor: 'var(--sucesso)' };
  if (conta.vencimento && conta.vencimento < todayISO()) return { chave: 'atrasado', label: 'Atrasado', cor: 'var(--perigo)' };
  return { chave: 'pendente', label: 'Pendente', cor: 'var(--alerta)' };
}

function prioridadeClasse(p) {
  return { Baixa: 'prio-baixa', Média: 'prio-media', Alta: 'prio-alta' }[p] || '';
}

function openModal({ title, body, foot, size }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  const overlay = el('div', {
    class: 'modal-overlay',
    onclick: (e) => { if (e.target === overlay) closeModal(); },
  });
  const closeBtn = el('button', { class: 'icon-btn', type: 'button', onclick: closeModal, 'aria-label': 'Fechar' });
  closeBtn.style.fontSize = '20px';
  closeBtn.innerHTML = '&times;';
  const head = el('div', { class: 'modal-head' }, [el('h3', {}, title), closeBtn]);
  const box = el('div', { class: `modal-box ${size ? 'modal-' + size : ''}` }, [
    head,
    el('div', { class: 'modal-body' }, body),
  ]);
  if (foot) box.append(el('div', { class: 'modal-foot' }, foot));
  overlay.append(box);
  root.append(overlay);
  document.addEventListener('keydown', escCloseOnce);
}

function escCloseOnce(e) {
  if (e.key === 'Escape') { closeModal(); }
}

function closeModal() {
  document.getElementById('modal-root').innerHTML = '';
  document.removeEventListener('keydown', escCloseOnce);
}

// true quando a tela é de celular (mesmo ponto de quebra do CSS).
function ehCelular() {
  return window.matchMedia('(max-width: 640px)').matches;
}
