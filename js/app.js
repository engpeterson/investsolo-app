/* InvestSolo — bootstrap, navegação, login, notificações */

const AppState = {
  filters: { busca: '', cidade: '', responsavel: '', status: '', prioridade: '', mes: '', ano: '', pontosMin: '' },
  currentView: 'dashboard',
};

const Views = {
  dashboard: Dashboard,
  agenda: Agenda,
  clientes: ClientesView,
  obras: ObrasView,
  relatorios: RelatoriosView,
  'contas-pagar': ContasPagarView,
  'dias-trabalhados': DiasTrabalhadosView,
  usuarios: UsuariosView,
  refreshCurrent() {
    const view = this[AppState.currentView];
    const container = document.getElementById(`view-${AppState.currentView}`);
    if (view && container) view.render(container);
    renderNotifications();
  },
};

function switchView(viewId) {
  if (!Auth.can(viewId)) { toast('Você não tem permissão para acessar esta seção.', 'error'); return; }
  AppState.currentView = viewId;
  document.querySelectorAll('.nav-item[data-view], .bnav-item[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === viewId));
  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
  document.getElementById(`view-${viewId}`).classList.remove('hidden');
  Views[viewId].render(document.getElementById(`view-${viewId}`));
  fecharMenuLateral();
  document.querySelector('.content').scrollTop = 0;
}

function fecharMenuLateral() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-backdrop').classList.remove('open');
}
function abrirMenuLateral() {
  document.getElementById('sidebar').classList.add('open');
  document.getElementById('sidebar-backdrop').classList.add('open');
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  DB.setTheme(theme);
}

function tituloNotif(tipo) {
  return { amanha: 'Serviço amanhã', atraso: 'Relatório atrasado', cobranca: 'Cobrança vencida', whatsapp: 'Mensagem pendente' }[tipo] || 'Aviso';
}

function computeNotifications() {
  const hoje = todayISO();
  const amanha = addDaysISO(hoje, 1);
  const notifs = [];
  DB.getObras().filter(o => !o.arquivada).forEach(o => {
    if (o.dataExecucao === amanha && o.status === 'agendados') {
      notifs.push({ tipo: 'amanha', chave: `amanha:${o.id}`, texto: `Serviço "${o.nomeObra}" é amanhã (${formatDateBR(o.dataExecucao)}).` });
    }
    if (o.status === 'relatorio' && o.prazoRelatorio && o.prazoRelatorio < hoje) {
      notifs.push({ tipo: 'atraso', chave: `atraso:${o.id}`, texto: `Relatório da obra "${o.nomeObra}" está atrasado (prazo ${formatDateBR(o.prazoRelatorio)}).` });
    }
    if (o.status === 'cobrar' && o.dataVencimentoCobranca && o.dataVencimentoCobranca < hoje) {
      notifs.push({ tipo: 'cobranca', chave: `cobranca:${o.id}`, texto: `Cobrança da obra "${o.nomeObra}" está vencida (venceu ${formatDateBR(o.dataVencimentoCobranca)}).` });
    }
    if (!o.mensagemEnviada && o.status !== 'cobrar') {
      notifs.push({ tipo: 'whatsapp', chave: `whatsapp:${o.id}`, texto: `Cliente da obra "${o.nomeObra}" ainda não recebeu mensagem no WhatsApp.` });
    }
  });
  return notifs;
}

// O número no sininho conta só as notificações cuja chave ainda não está na
// lista de "vistas" (guardada no localStorage). Abrir o painel marca todas as
// notificações atuais como vistas, zerando o número — mas ele volta a subir
// assim que surgir uma notificação nova (chave ainda não vista).
function renderNotifications() {
  const notifs = computeNotifications();
  const vistas = new Set(DB.getNotifsVistas());
  const naoVistas = notifs.filter(n => !vistas.has(n.chave));

  const countEl = document.getElementById('notif-count');
  countEl.textContent = String(naoVistas.length);
  countEl.classList.toggle('hidden', naoVistas.length === 0);

  const panel = document.getElementById('notif-panel');
  panel.innerHTML = '';
  if (!notifs.length) {
    panel.appendChild(el('div', { class: 'notif-empty' }, 'Nenhuma notificação no momento.'));
  } else {
    notifs.forEach(n => {
      panel.appendChild(el('div', { class: 'notif-item' }, [el('strong', {}, tituloNotif(n.tipo)), n.texto]));
    });
  }
}

function marcarNotificacoesComoVistas() {
  const chaves = computeNotifications().map(n => n.chave);
  DB.setNotifsVistas(chaves);
  renderNotifications();
}

function prepararTelaLogin() {
  const campo = document.getElementById('login-email');
  try { if (!campo.value) campo.value = localStorage.getItem('is_ultimo_email') || ''; } catch (e) { /* ignora */ }
  const aviso = document.getElementById('login-aviso');
  if (aviso) aviso.classList.toggle('hidden', Nuvem.configurada());
}

function boot() {
  const user = Auth.getCurrentUser();
  const loginScreen = document.getElementById('login-screen');
  const appShell = document.getElementById('app-shell');

  if (!user) {
    loginScreen.classList.remove('hidden');
    appShell.classList.add('hidden');
    prepararTelaLogin();
    applyTheme(DB.getTheme());
    const st = document.getElementById('nuvem-status');
    if (st) st.classList.add('hidden');
    return;
  }

  loginScreen.classList.add('hidden');
  appShell.classList.remove('hidden');
  document.getElementById('user-nome').textContent = user.nome;
  document.getElementById('user-perfil').textContent = user.perfil;
  document.getElementById('user-avatar').textContent = iniciais(user.nome);

  document.querySelectorAll('.nav-item[data-view], .bnav-item[data-view]').forEach(btn => {
    btn.classList.toggle('hidden', !Auth.can(btn.dataset.view));
  });

  DB.gerarContasRecorrentesDoMes();
  DB.gerarFinancasPessoaisRecorrentesDoMes();
  applyTheme(DB.getTheme());
  const primeiraSecaoPermitida = (PERMISSOES[user.perfil] || ['dashboard'])[0];
  switchView(Auth.can('dashboard') ? 'dashboard' : primeiraSecaoPermitida);
  renderNotifications();
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const botao = e.target.querySelector('button[type=submit]');
  const email = document.getElementById('login-email').value;
  const senha = document.getElementById('login-senha').value;
  botao.disabled = true;
  const textoOriginal = botao.textContent;
  botao.textContent = 'Entrando…';
  try {
    const res = await Auth.login(email, senha);
    if (!res.ok) { toast(res.msg, 'error'); return; }
    document.getElementById('login-senha').value = '';
    boot();
    Nuvem.iniciarSync();
    Nuvem._status('ok');
  } catch (err) {
    toast(`Erro ao entrar: ${err.message || err}`, 'error');
  } finally {
    botao.disabled = false;
    botao.textContent = textoOriginal;
  }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  if (Nuvem.pendentes.size) {
    try { await Nuvem.flush(); } catch (e) {
      if (!window.confirm('Algumas alterações ainda não foram salvas na nuvem (sem conexão). Sair mesmo assim?')) return;
    }
  }
  await Auth.logout();
  location.reload();
});

window.addEventListener('beforeunload', (e) => {
  if (Nuvem.pendentes.size || Nuvem._salvando) { e.preventDefault(); e.returnValue = ''; }
});

document.getElementById('theme-toggle').addEventListener('click', () => {
  const atual = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(atual);
});

document.getElementById('hamburger').addEventListener('click', () => {
  if (document.getElementById('sidebar').classList.contains('open')) fecharMenuLateral();
  else abrirMenuLateral();
});
document.getElementById('bnav-mais').addEventListener('click', abrirMenuLateral);
document.getElementById('sidebar-backdrop').addEventListener('click', fecharMenuLateral);

// No celular as tabelas viram cartões: cada célula recebe o nome da coluna
// (data-label) para aparecer como rótulo. Vale para todas as telas, inclusive
// as que se redesenham depois de filtros ou edições.
function rotularTabelas(raiz) {
  raiz.querySelectorAll('table.data-table').forEach((tabela) => {
    const titulos = [...tabela.querySelectorAll('thead th')].map(th => th.textContent.trim());
    if (!titulos.length) return;
    tabela.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((td, i) => {
        if (titulos[i] && !td.hasAttribute('data-label')) td.setAttribute('data-label', titulos[i]);
      });
    });
  });
}
new MutationObserver(() => rotularTabelas(document)).observe(document.body, { childList: true, subtree: true });

document.querySelectorAll('.nav-item[data-view], .bnav-item[data-view]').forEach(btn => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

document.getElementById('global-search').addEventListener('input', debounce((e) => {
  AppState.filters.busca = e.target.value;
  Views.refreshCurrent();
}, 250));

document.getElementById('notif-btn').addEventListener('click', () => {
  const panel = document.getElementById('notif-panel');
  const vaiAbrir = panel.classList.contains('hidden');
  panel.classList.toggle('hidden');
  if (vaiAbrir) marcarNotificacoesComoVistas();
});
document.addEventListener('click', (e) => {
  const wrap = document.querySelector('.notif-wrap');
  const panel = document.getElementById('notif-panel');
  if (wrap && panel && !wrap.contains(e.target)) panel.classList.add('hidden');
});

// O Assistente de IA foi removido do app: apaga do navegador a chave de API e o
// histórico de conversa que ele guardava (libera espaço e não deixa a chave solta).
['is_ia_config', 'is_ia_historico'].forEach((k) => { try { localStorage.removeItem(k); } catch (e) { /* ignora */ } });

// Início: com a nuvem configurada, os dados vêm do Supabase depois do login.
// Se a janela foi só recarregada (sessão ainda aberta), recarrega os dados e segue.
(async function iniciar() {
  Nuvem.init();
  if (!Nuvem.sb) { DB.clearCurrentUser(); boot(); return; }
  const sessao = await Nuvem.sessao().catch(() => null);
  if (sessao && DB.getCurrentUser()) {
    try {
      await Nuvem.carregarTudo();
      boot();
      Nuvem.iniciarSync();
      Nuvem._status('ok');
      return;
    } catch (e) {
      console.warn('Falha recarregando dados da nuvem', e);
    }
  }
  DB.clearCurrentUser();
  if (sessao) await Nuvem.sb.auth.signOut().catch(() => {});
  boot();
})();
