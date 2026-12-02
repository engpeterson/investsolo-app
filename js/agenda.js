/* InvestSolo — Agenda (FullCalendar: mensal, semanal, diária) */

const Agenda = {
  calendar: null,

  render(container) {
    if (this.calendar) { this.calendar.destroy(); this.calendar = null; }
    container.innerHTML = '';

    const novoBtn = el('button', { class: 'btn btn-primary', type: 'button' }, '+ Novo serviço');
    novoBtn.addEventListener('click', () => openObraModal(null, { data: todayISO() }));

    const header = el('div', { class: 'view-header' }, [
      el('h2', {}, 'Agenda'),
      el('div', { class: 'view-actions', style: 'align-items:center;' }, [novoBtn]),
    ]);
    const calEl = el('div', { id: 'calendar-el' });
    container.append(header, calEl);
    this.initCalendar(calEl);
  },

  initCalendar(calEl) {
    // Obras finalizadas e arquivadas continuam aparecendo na Agenda (histórico dos serviços).
    const obras = DB.getObras();
    // O FullCalendar trata o "end" de eventos allDay como exclusivo, então soma-se
    // 1 dia à data de término para a barra cobrir visualmente o último dia do serviço.
    // Uma barra por trecho de dias seguidos de trabalho: dias em que a obra não
    // trabalha (sábado/domingo desligados naquela obra) ficam sem barra.
    const events = [];
    obras.forEach(o => {
      trechosDeTrabalhoDaObra(o).forEach((t, i) => {
        events.push({
          id: o.id,
          groupId: o.id,
          title: o.nomeObra,
          start: t.inicio,
          end: addDaysISO(t.fim, 1),
          allDay: true,
          color: PRIO_CORES[o.prioridade] || '#0A3D91',
          extendedProps: { status: o.status, trecho: i },
        });
      });
    });

    this.calendar = new FullCalendar.Calendar(calEl, {
      locale: 'pt-br',
      height: 'auto',
      // No celular a grade do mês fica apertada demais: abre em lista da semana.
      headerToolbar: ehCelular()
        ? { left: 'prev,next', center: 'title', right: 'listWeek,dayGridMonth' }
        : { left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay' },
      buttonText: { listWeek: 'Lista', dayGridMonth: 'Mês' },
      initialView: ehCelular() ? 'listWeek' : 'dayGridMonth',
      longPressDelay: 350,
      events,
      editable: true,
      eventClick: (info) => openObraModal(info.event.id),
      dateClick: (info) => this.showDayPanel(info.dateStr),
      eventDrop: (info) => {
        const obra = DB.getObra(info.event.id);
        if (!obra) return;
        // A obra pode estar desenhada em vários trechos; o deslocamento é medido pelo
        // trecho arrastado e aplicado ao período inteiro, mantendo a duração do serviço.
        const deslocamento = diasEntre(info.oldEvent.startStr.slice(0, 10), info.event.startStr.slice(0, 10));
        const anteriorInicio = obra.dataExecucao;
        const anteriorTermino = obra.dataTerminoExecucao || obra.dataExecucao;
        const novoInicio = addDaysISO(anteriorInicio, deslocamento);
        const novoTermino = addDaysISO(anteriorTermino, deslocamento);
        const diaBloqueado = extremoBloqueadoDoPeriodo(novoInicio, novoTermino, configDiasDaObra(obra));
        if (diaBloqueado) {
          info.revert();
          toast(`Não é possível reagendar para ${formatDateBR(diaBloqueado)} (${nomeDiaSemana(diaBloqueado)}) — esta obra não trabalha nesse dia.`, 'error');
          return;
        }
        obra.dataExecucao = novoInicio;
        obra.dataTerminoExecucao = novoTermino;
        DB.upsertObra(obra);
        DB.addHistorico(obra.id, `Execução reagendada de ${formatDateBR(anteriorInicio)}–${formatDateBR(anteriorTermino)} para ${formatDateBR(obra.dataExecucao)}–${formatDateBR(obra.dataTerminoExecucao)}`);
        toast('Serviço reagendado.', 'success');
        // Redesenha para todos os trechos da obra irem juntos para o novo período.
        this.render(document.getElementById('view-agenda'));
      },
    });
    this.calendar.render();
  },

  showDayPanel(dateStr) {
    const obras = DB.getObras().filter(o => obraTrabalhaNoDia(o, dateStr));
    const rows = obras.length
      ? obras.map(o => {
          const row = el('div', { class: 'wa-client-row' }, [
            el('div', { class: 'info' }, [el('strong', {}, o.nomeObra), el('span', {}, `${o.cidade}/${o.estado} — ${labelStatus(o.status)}`)]),
          ]);
          row.style.cursor = 'pointer';
          row.addEventListener('click', () => { closeModal(); openObraModal(o.id); });
          return row;
        })
      : [el('div', { class: 'empty-state' }, 'Nenhum serviço nesta data.')];

    const novoBtn = el('button', { class: 'btn btn-primary', type: 'button' }, '+ Criar novo serviço nesta data');
    novoBtn.addEventListener('click', () => {
      closeModal();
      openObraModal(null, { data: dateStr });
    });

    openModal({
      title: `Serviços em ${formatDateBR(dateStr)}`,
      body: el('div', {}, [...rows, el('div', { style: 'margin-top:14px;' }, novoBtn)]),
      foot: [el('button', { class: 'btn btn-ghost', type: 'button', onclick: closeModal }, 'Fechar')],
      size: 'sm',
    });
  },
};
