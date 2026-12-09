/* InvestSolo — autenticação (login com e-mail e senha pelo Supabase).
 * A senha fica só no Supabase; a lista de Usuários do app guarda nome, e-mail e perfil.
 * Só entra quem tem login no Supabase E está cadastrado em Usuários. */

const PERFIS = ['Administrador', 'Administrativo', 'Campo', 'Financeiro'];

const PERMISSOES = {
  Administrador: ['dashboard', 'agenda', 'clientes', 'obras', 'relatorios', 'usuarios', 'contas-pagar', 'dias-trabalhados'],
  Administrativo: ['dashboard', 'agenda', 'clientes', 'obras', 'relatorios', 'dias-trabalhados'],
  Campo: ['dashboard', 'agenda', 'obras'],
  Financeiro: ['dashboard', 'clientes', 'obras', 'relatorios', 'contas-pagar', 'dias-trabalhados'],
};

const Auth = {
  getCurrentUser() { return DB.getCurrentUser(); },

  async login(email, senha) {
    email = (email || '').trim().toLowerCase();
    if (!Nuvem.sb) return { ok: false, msg: 'A nuvem não está configurada (js/config.js).' };
    const r = await Nuvem.entrar(email, senha);
    if (!r.ok) return r;

    try {
      const linhas = await Nuvem.carregarTudo();
      if (linhas === 0) {
        await MigracaoNuvem.executar(email);
        await Nuvem.carregarTudo();
      }
    } catch (e) {
      await Nuvem.sair();
      return { ok: false, msg: `Entrou, mas não conseguiu carregar os dados: ${e.message || e}` };
    }

    const perfil = DB.getUsers().find(u => (u.email || '').trim().toLowerCase() === email);
    if (!perfil) {
      await Nuvem.sair();
      return { ok: false, msg: 'Este e-mail não está cadastrado em Usuários. Peça ao administrador para cadastrar você.' };
    }
    DB.setCurrentUser({ id: perfil.id, nome: perfil.nome, email: perfil.email, perfil: perfil.perfil });
    try { localStorage.setItem('is_ultimo_email', email); } catch (e) { /* ignora */ }
    return { ok: true };
  },

  async logout() {
    DB.clearCurrentUser();
    await Nuvem.sair();
  },

  can(secao) {
    const user = this.getCurrentUser();
    if (!user) return false;
    return (PERMISSOES[user.perfil] || []).includes(secao);
  },
};

// Restrição específica: só o usuário "Peterson" (administrador/dono) enxerga valores financeiros previstos.
function isPeterson(user) {
  return !!user && (user.nome || '').trim().toLowerCase() === 'peterson';
}
