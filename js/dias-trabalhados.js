/* InvestSolo — Dias trabalhados dos funcionários (folha de ponto no formato da planilha da empresa)
 *
 * Cada funcionário tem uma folha por período (datas de início e fim escolhidas pelo usuário)
 * com linhas: DATA | VALORES | EMPRESA. Faltas, descontos (ex.: transporte, adiantamento) e
 * dias especiais (sábado, feriado) ficam destacados em amarelo; o total aparece no rodapé.
 */

const ICON_PONTO = '<svg viewBox="0 0 24 24"><path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4"/></svg>';

const TIPOS_PONTO = [
  { id: 'dia', label: 'Dia trabalhado' },
  { id: 'falta', label: 'Falta' },
  { id: 'desconto', label: 'Desconto (transporte, adiantamento...)' },
  { id: 'acrescimo', label: 'Acréscimo / extra' },
];

// ---- datas (sempre em AAAA-MM-DD, sem depender de fuso) ----
function addMesesISO(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const ultimo = new Date(ny, nm, 0).getDate();
  const p = (v) => String(v).padStart(2, '0');
  return `${ny}-${p(nm)}-${p(Math.min(d, ultimo))}`;
}

// Período padrão, como na planilha da empresa: do dia 21 ao dia 20 do mês seguinte.
function periodoPadraoPonto() {
  const hoje = todayISO();
  const dia = Number(hoje.slice(8, 10));
  const base = dia >= 21 ? hoje.slice(0, 8) + '21' : addMesesISO(hoje.slice(0, 8) + '21', -1);
  return { inicio: base, fim: addMesesISO(base, 1).slice(0, 8) + '20' };
}

function fmtValorPonto(v) {
  const n = Number(v) || 0;
  return n === 0 ? 'R$ -' : formatMoneyBR(n);
}

// Funcionários iniciais da folha. Os ids são fixos de propósito: se dois computadores
// criarem a lista ao mesmo tempo (nuvem ainda vazia), a mesclagem por id os junta em vez
// de duplicar. Só primeiros nomes; o nome completo é preenchido na própria tela.
const FUNCIONARIOS_PONTO_INICIAIS = ['Edmilson', 'Regis', 'Oséias', 'Kleber', 'Marco'];
function garantirFuncionariosPonto() {
  const atual = DB.getFuncionariosPonto();
  if (atual.length) return atual;
  const lista = FUNCIONARIOS_PONTO_INICIAIS.map(nome => ({
    id: 'fnc-' + nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    nome, nomeCompleto: '', diaria: 200,
  }));
  DB.saveFuncionariosPonto(lista);
  return lista;
}

// ---- pagamento do período ----
function pagamentosDoFunc(funcId) {
  return DB.getPagamentosPonto().filter(p => p.funcionarioId === funcId).sort((a, b) => a.inicio.localeCompare(b.inicio));
}
// Início do período em aberto: o dia seguinte ao último pagamento (ou o padrão 21 se nunca pagou).
function inicioAbertoPonto(funcId) {
  const pg = pagamentosDoFunc(funcId);
  return pg.length ? addDaysISO(pg[pg.length - 1].fim, 1) : periodoPadraoPonto().inicio;
}
// O pagamento vale só até o último dia lançado; assim os dias seguintes nunca ficam travados.
function normalizarPagamentosPonto() {
  const lancs = DB.getLancamentosPonto();
  const lista = DB.getPagamentosPonto();
  let mudou = false;
  lista.forEach(p => {
    const datas = lancs.filter(l => l.funcionarioId === p.funcionarioId && l.data >= p.inicio && l.data <= p.fim).map(l => l.data).sort();
    const ultima = datas[datas.length - 1];
    if (ultima && ultima < p.fim) { p.fim = ultima; mudou = true; }
  });
  if (mudou) DB.savePagamentosPonto(lista);
}
// Data dentro de algum período já pago do funcionário (trava edição/exclusão/novos lançamentos)
function dataEmPeriodoPago(funcId, data) {
  return DB.getPagamentosPonto().find(p => p.funcionarioId === funcId && data >= p.inicio && data <= p.fim);
}

function exportarPagamentoPDF(func, periodo, lancamentos, pagamento) {
  if (!window.jspdf) { toast('Biblioteca de PDF não carregada.', 'error'); return; }
  if (!lancamentos.length) { toast('Não há lançamentos neste período para exportar.', 'error'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const diasTrab = lancamentos.filter(l => l.tipo === 'dia').length;
  const faltas = lancamentos.filter(l => l.tipo === 'falta').length;
  const total = lancamentos.reduce((s, l) => s + (Number(l.valor) || 0), 0);
  const nome = func.nomeCompleto || func.nome;

  doc.setFontSize(16); doc.setTextColor(10, 61, 145);
  doc.text('InvestSolo — Dias Trabalhados', 14, 18);
  doc.setFontSize(12); doc.setTextColor(40);
  doc.text(nome, 14, 27);
  doc.setFontSize(10); doc.setTextColor(90);
  doc.text(`Período: ${formatDateBR(periodo.inicio)} a ${formatDateBR(periodo.fim)}`, 14, 33);
  if (pagamento) { doc.setTextColor(20, 120, 60); doc.text(`PAGO em ${formatDateBR(pagamento.pagoEm)}`, 14, 39); }

  const destaca = (l) => l.destaque || l.tipo === 'falta' || l.tipo === 'desconto' || l.tipo === 'acrescimo';
  doc.autoTable({
    startY: pagamento ? 44 : 38,
    head: [['Data', 'Valores', 'Empresa']],
    body: lancamentos.map(l => [formatDateBR(l.data), fmtValorPonto(l.valor), l.tipo === 'falta' && !l.descricao ? 'FALTA' : (l.descricao || '')]),
    foot: [['TOTAL', formatMoneyBR(total), `${diasTrab} dia(s) trabalhado(s) · ${faltas} falta(s)`]],
    headStyles: { fillColor: [10, 61, 145] },
    footStyles: { fillColor: [235, 238, 243], textColor: 20, fontStyle: 'bold' },
    styles: { fontSize: 10, cellPadding: 1.8 },
    didParseCell: (d) => {
      if (d.section === 'body' && destaca(lancamentos[d.row.index])) { d.cell.styles.fillColor = [255, 243, 163]; d.cell.styles.fontStyle = 'bold'; }
    },
  });
  const arq = (func.nome + '-' + periodo.inicio + '-a-' + periodo.fim).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9-]+/g, '-');
  doc.save(`dias-trabalhados-${arq}.pdf`);
  toast('PDF gerado.', 'success');
}

const DiasTrabalhadosView = {
  funcionarioId: null,
  // Cada funcionário tem o seu período: começa numa data e segue em aberto até ser pago.
  _inicioDe(funcId) {
    const salvo = DB._read(STORAGE_KEYS.PONTO_PERIODO, {});
    return (salvo && typeof salvo[funcId] === 'string' && salvo[funcId]) || inicioAbertoPonto(funcId);
  },
  _setInicio(funcId, inicio) {
    const salvo = DB._read(STORAGE_KEYS.PONTO_PERIODO, {});
    const novo = (salvo && !salvo.inicio) ? { ...salvo } : {};
    novo[funcId] = inicio;
    DB._write(STORAGE_KEYS.PONTO_PERIODO, novo);
  },

  render(container) {
    container.innerHTML = '';
    const funcionarios = garantirFuncionariosPonto();
    if (!funcionarios.some(f => f.id === this.funcionarioId)) this.funcionarioId = funcionarios[0].id;
    const func = funcionarios.find(f => f.id === this.funcionarioId);
    normalizarPagamentosPonto();
    const inicio = this._inicioDe(func.id);
    const pagamentos = pagamentosDoFunc(func.id);
    const pagamento = pagamentos.find(p => p.inicio === inicio);
    const proximoPg = pagamentos.find(p => p.inicio > inicio);
    // fim: o do pagamento, ou o dia anterior ao próximo pagamento; em aberto não tem fim.
    const fimView = pagamento ? pagamento.fim : (proximoPg ? addDaysISO(proximoPg.inicio, -1) : null);

    const lancamentos = DB.getLancamentosPonto()
      .filter(l => l.funcionarioId === func.id && l.data >= inicio && (!fimView || l.data <= fimView))
      .sort((a, b) => a.data.localeCompare(b.data) || (a.ordem || 0) - (b.ordem || 0));
    const ultimaData = lancamentos.length ? lancamentos[lancamentos.length - 1].data : inicio;
    const periodo = { inicio, fim: fimView || ultimaData };

    // ---- cabeçalho com indicadores ----
    const diasTrab = lancamentos.filter(l => l.tipo === 'dia').length;
    const faltas = lancamentos.filter(l => l.tipo === 'falta').length;
    const total = lancamentos.reduce((s, l) => s + (Number(l.valor) || 0), 0);
    const indicators = el('div', { class: 'indicators' });
    [
      { lbl: 'Dias trabalhados', val: String(diasTrab), accent: 'azul' },
      { lbl: 'Faltas', val: String(faltas), accent: 'alerta' },
      { lbl: 'Total do período', val: formatMoneyBR(total), accent: 'sucesso' },
    ].forEach(c => indicators.appendChild(el('div', { class: 'indicator-card' }, [
      el('div', { class: 'indicator-icon', style: `--accent: var(--${c.accent})`, html: ICON_PONTO }),
      el('div', {}, [el('div', { class: 'val' }, c.val), el('div', { class: 'lbl' }, c.lbl)]),
    ])));

    const acoes = [];
    const pdfBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, 'Exportar PDF');
    pdfBtn.addEventListener('click', () => exportarPagamentoPDF(func, periodo, lancamentos, pagamento));
    acoes.push(pdfBtn);
    if (pagamento) {
      const reabrirBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, 'Reabrir período');
      reabrirBtn.addEventListener('click', () => {
        if (!confirmDialog('Reabrir este período? Ele deixa de constar como pago e os lançamentos voltam a poder ser editados.')) return;
        DB.deletePagamentoPonto(pagamento.id);
        toast('Período reaberto.', 'success');
        Views.refreshCurrent();
      });
      const novaBtn = el('button', { class: 'btn btn-primary', type: 'button' }, '+ Nova marcação');
      novaBtn.addEventListener('click', () => {
        const ini = inicioAbertoPonto(func.id);
        this._setInicio(func.id, ini);
        Views.refreshCurrent();
        toast('Nova marcação aberta a partir de ' + formatDateBR(ini) + '.', 'success');
      });
      acoes.push(reabrirBtn, novaBtn);
    } else {
      const pagarBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, 'Marcar como pago');
      pagarBtn.addEventListener('click', () => {
        if (!lancamentos.length) { toast('Não há lançamentos neste período para pagar.', 'error'); return; }
        if (!confirmDialog(`Marcar como pago de ${formatDateBR(periodo.inicio)} até ${formatDateBR(ultimaData)} (${func.nome}, ${formatMoneyBR(total)})? Os lançamentos desse intervalo ficam travados; os dias seguintes continuam livres.`)) return;
        DB.addPagamentoPonto({
          id: uid('pgto'), funcionarioId: func.id, inicio: periodo.inicio, fim: ultimaData,
          total, dias: diasTrab, faltas, pagoEm: todayISO(), por: (Auth.getCurrentUser() || {}).nome || '',
        });
        this._setInicio(func.id, periodo.inicio);
        toast('Período marcado como pago.', 'success');
        Views.refreshCurrent();
      });
      const novoBtn = el('button', { class: 'btn btn-primary', type: 'button' }, '+ Lançar dia');
      novoBtn.addEventListener('click', () => openLancamentoPontoModal(null, func));
      acoes.push(pagarBtn, novoBtn);
    }
    container.appendChild(el('div', { class: 'view-header' }, [
      el('h2', {}, 'Dias Trabalhados'),
      indicators,
      el('div', { class: 'view-actions' }, acoes),
    ]));

    // ---- abas por funcionário ----
    const tabs = el('div', { class: 'modal-tabs' }, funcionarios.map(f => {
      const t = el('button', { type: 'button', class: `modal-tab ${f.id === func.id ? 'active' : ''}` }, f.nome);
      t.addEventListener('click', () => { this.funcionarioId = f.id; Views.refreshCurrent(); });
      return t;
    }));
    container.appendChild(tabs);

    // ---- período (sem data final: segue em aberto até marcar como pago) ----
    const inicioInp = el('input', { type: 'date', value: inicio });
    if (pagamento) inicioInp.disabled = true;
    inicioInp.addEventListener('change', () => {
      if (!inicioInp.value) { toast('Informe a data de início.', 'error'); return; }
      this._setInicio(func.id, inicioInp.value);
      Views.refreshCurrent();
    });
    const anteriorPg = [...pagamentos].reverse().find(p => p.inicio < inicio);
    const anterior = el('button', { class: 'btn btn-ghost btn-sm', type: 'button', title: 'Ver o período pago anterior' }, '‹ Período anterior');
    if (!anteriorPg) anterior.disabled = true;
    anterior.addEventListener('click', () => { this._setInicio(func.id, anteriorPg.inicio); Views.refreshCurrent(); });
    const editarFuncBtn = el('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, 'Editar funcionário');
    editarFuncBtn.addEventListener('click', () => openFuncionarioPontoModal(func));
    container.appendChild(el('div', { class: 'filters-bar' }, [
      anterior, el('label', { class: 'ponto-periodo' }, [pagamento ? 'Período de ' : 'A partir de ', inicioInp]), editarFuncBtn,
    ]));

    // ---- folha (formato da planilha) ----
    const titulo = `${func.nomeCompleto || func.nome} — ${fimView ? formatDateBR(inicio) + ' a ' + formatDateBR(fimView) : 'a partir de ' + formatDateBR(inicio)}`;
    const sheet = el('div', { class: 'ponto-sheet' }, [el('div', { class: 'ponto-titulo' }, titulo)]);
    if (pagamento) sheet.appendChild(el('div', { class: 'ponto-pago' }, `PAGO em ${formatDateBR(pagamento.pagoEm)} · ${formatMoneyBR(pagamento.total)}`));
    if (!lancamentos.length) {
      sheet.appendChild(el('div', { class: 'empty-state' }, 'Nenhum lançamento neste período. Use "+ Lançar dia".'));
    } else {
      const rows = lancamentos.map(l => criarLinhaPonto(l, func, !!pagamento));
      rows.push(el('tr', { class: 'ponto-total' }, [
        el('td', { 'data-label': 'Total' }, 'TOTAL'), el('td', { 'data-label': 'Valores' }, formatMoneyBR(total)), el('td', { colspan: '2', 'data-label': 'Resumo' }, `${diasTrab} dia(s) trabalhado(s) · ${faltas} falta(s)`),
      ]));
      sheet.appendChild(el('table', { class: 'data-table ponto-table' }, [
        el('thead', {}, el('tr', {}, ['Data', 'Valores', 'Empresa', 'Ações'].map(h => el('th', {}, h)))),
        el('tbody', {}, rows),
      ]));
    }
    container.appendChild(sheet);
  },
};

function criarLinhaPonto(l, func, travado) {
  const destacar = l.destaque || l.tipo === 'falta' || l.tipo === 'desconto' || l.tipo === 'acrescimo';
  const editBtn = el('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, 'Editar');
  editBtn.addEventListener('click', () => openLancamentoPontoModal(l.id, func));
  const excluirBtn = el('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, 'Excluir');
  excluirBtn.addEventListener('click', () => {
    if (!confirmDialog(`Excluir o lançamento de ${formatDateBR(l.data)}?`)) return;
    DB.deleteLancamentoPonto(l.id);
    toast('Lançamento excluído.', 'success');
    Views.refreshCurrent();
  });
  const texto = l.tipo === 'falta' && !l.descricao ? 'FALTA' : (l.descricao || '');
  return el('tr', { class: destacar ? 'ponto-destaque' : '' }, [
    el('td', {}, formatDateBR(l.data)),
    el('td', {}, fmtValorPonto(l.valor)),
    el('td', {}, texto),
    (travado || dataEmPeriodoPago(func.id, l.data))
      ? el('td', { class: 'ponto-vazio' })
      : el('td', { class: 'table-actions' }, [editBtn, excluirBtn]),
  ]);
}

function openLancamentoPontoModal(lancId, func) {
  const isNew = !lancId;
  const original = isNew ? null : DB.getLancamentoPonto(lancId);
  if (!isNew && !original) { toast('Lançamento não encontrado.', 'error'); return; }
  const inicioView = DiasTrabalhadosView._inicioDe(func.id);
  const l = original ? { ...original } : {
    tipo: 'dia', data: todayISO() >= inicioView ? todayISO() : inicioView,
    valor: func.diaria, descricao: '', destaque: false,
  };

  const refs = {};
  refs.data = el('input', { type: 'date', value: l.data, required: '' });
  refs.tipo = el('select', {}, TIPOS_PONTO.map(t => el('option', { value: t.id }, t.label)));
  refs.tipo.value = l.tipo;
  refs.valor = el('input', { type: 'number', min: '0', step: '1', value: Math.abs(Number(l.valor) || 0) });
  refs.descricao = el('input', { type: 'text', value: l.descricao || '', list: 'ponto-obras-lista', placeholder: 'Ex.: 811 - Andrade & Rocha, TRANSPORTE, EMPRESA' });
  const lista = el('datalist', { id: 'ponto-obras-lista' }, [
    ...[...new Set(DB.getObras().map(o => o.nomeObra).filter(Boolean))].map(n => el('option', { value: n })),
    el('option', { value: 'EMPRESA' }),
  ]);
  refs.destaque = el('input', { type: 'checkbox' });
  refs.destaque.checked = !!l.destaque;
  const destaqueLabel = el('label', { class: 'field col-2', style: 'flex-direction:row;align-items:center;gap:8px;' }, [refs.destaque, 'Destacar em amarelo (ex.: sábado, feriado)']);

  refs.ate = el('input', { type: 'date', value: '', min: l.data });
  refs.fds = el('input', { type: 'checkbox' });
  const fdsLabel = el('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:8px;' }, [refs.fds, 'Incluir sábados e domingos']);
  const repetirBox = el('div', { class: 'form-grid col-2' }, [
    field('Repetir até (opcional — um lançamento por dia)', refs.ate),
    fdsLabel,
  ]);

  const valorField = field('Valor (R$)', refs.valor);
  function aoMudarTipo(auto) {
    const t = refs.tipo.value;
    valorField.style.display = t === 'falta' ? 'none' : '';
    repetirBox.style.display = isNew && (t === 'dia' || t === 'falta') ? '' : 'none';
    if (auto) {
      if (t === 'dia') refs.valor.value = func.diaria;
      if (t === 'falta') refs.valor.value = 0;
    }
    if (t === 'falta' && !refs.descricao.value.trim()) refs.descricao.value = 'FALTA';
    if (t !== 'falta' && refs.descricao.value === 'FALTA' && auto) refs.descricao.value = '';
    valorField.firstChild.nodeValue = t === 'desconto' ? 'Valor do desconto (R$)' : 'Valor (R$)';
  }
  refs.tipo.addEventListener('change', () => aoMudarTipo(true));
  refs.data.addEventListener('change', () => { refs.ate.min = refs.data.value; });

  const body = el('div', { class: 'form-grid' }, [
    field('Data', refs.data), field('Tipo', refs.tipo),
    valorField,
    field('Empresa / descrição', refs.descricao),
    destaqueLabel, repetirBox, lista,
  ]);
  aoMudarTipo(false);

  const cancelarBtn = el('button', { class: 'btn btn-ghost', type: 'button', onclick: closeModal }, 'Cancelar');
  const salvarBtn = el('button', { class: 'btn btn-primary', type: 'button' }, isNew ? 'Lançar' : 'Salvar alterações');
  salvarBtn.addEventListener('click', () => {
    const tipo = refs.tipo.value;
    if (!refs.data.value) { toast('Informe a data.', 'error'); return; }
    let valor = Number(refs.valor.value) || 0;
    if (tipo === 'falta') valor = 0;
    else if (valor <= 0) { toast('Informe um valor maior que zero.', 'error'); return; }
    if (tipo === 'desconto') valor = -Math.abs(valor);
    const descricao = refs.descricao.value.trim() || (tipo === 'falta' ? 'FALTA' : '');
    if (tipo !== 'falta' && !descricao) { toast('Informe a empresa/descrição (obra, transporte, etc.).', 'error'); return; }

    const intervalo = (isNew && (tipo === 'dia' || tipo === 'falta') && refs.ate.value) ? [refs.data.value, refs.ate.value] : [refs.data.value];
    for (let d = refs.data.value; d <= intervalo[intervalo.length - 1] && d; d = addDaysISO(d, 1)) {
      const pg = dataEmPeriodoPago(func.id, d);
      if (pg) { toast(`${formatDateBR(d)} está em um período já pago (${formatDateBR(pg.inicio)} a ${formatDateBR(pg.fim)}). Reabra o período para alterar.`, 'error'); return; }
      if (d > '2100-01-01') break;
    }
    const base = {
      funcionarioId: func.id, tipo, valor, descricao,
      destaque: refs.destaque.checked,
    };
    // Vários dias de uma vez: um lançamento por dia, pulando fim de semana se não marcado.
    if (isNew && (tipo === 'dia' || tipo === 'falta') && refs.ate.value) {
      if (refs.ate.value < refs.data.value) { toast('A data final não pode ser antes da inicial.', 'error'); return; }
      let n = 0;
      for (let d = refs.data.value, guarda = 0; d <= refs.ate.value && guarda < 400; d = addDaysISO(d, 1), guarda++) {
        const dow = new Date(d + 'T00:00:00').getDay();
        if (!refs.fds.checked && (dow === 0 || dow === 6) && d !== refs.data.value) continue;
        DB.upsertLancamentoPonto({ ...base, id: uid('pto'), data: d, ordem: Date.now() + n });
        n++;
      }
      closeModal();
      toast(`${n} lançamento(s) criado(s).`, 'success');
    } else {
      DB.upsertLancamentoPonto({ ...base, id: lancId || uid('pto'), data: refs.data.value, ordem: original ? original.ordem : Date.now() });
      closeModal();
      toast(isNew ? 'Lançamento criado.' : 'Lançamento atualizado.', 'success');
    }
    // Se o lançamento é anterior ao início exibido, recua o início para ele aparecer.
    if (refs.data.value < inicioView) DiasTrabalhadosView._setInicio(func.id, refs.data.value);
    Views.refreshCurrent();
  });

  openModal({
    title: `${isNew ? 'Lançar dia' : 'Editar lançamento'} — ${func.nome}`,
    body, foot: [cancelarBtn, salvarBtn], size: 'sm',
  });
}

function openFuncionarioPontoModal(func) {
  const nome = el('input', { type: 'text', value: func.nome, required: '' });
  const completo = el('input', { type: 'text', value: func.nomeCompleto || '', placeholder: 'Nome que aparece no título da folha' });
  const diaria = el('input', { type: 'number', min: '0', step: '1', value: func.diaria });
  const body = el('div', { class: 'form-grid' }, [
    field('Nome (aba)', nome), field('Valor da diária (R$)', diaria),
    field('Nome completo (título da folha)', completo, 'col-2'),
  ]);
  const salvar = el('button', { class: 'btn btn-primary', type: 'button' }, 'Salvar');
  salvar.addEventListener('click', () => {
    if (!nome.value.trim()) { toast('Informe o nome.', 'error'); return; }
    DB.upsertFuncionarioPonto({ ...func, nome: nome.value.trim(), nomeCompleto: completo.value.trim(), diaria: Number(diaria.value) || 0 });
    closeModal();
    toast('Funcionário atualizado. A nova diária vale para os próximos lançamentos.', 'success');
    Views.refreshCurrent();
  });
  openModal({
    title: `Editar funcionário — ${func.nome}`,
    body, foot: [el('button', { class: 'btn btn-ghost', type: 'button', onclick: closeModal }, 'Cancelar'), salvar], size: 'sm',
  });
}
