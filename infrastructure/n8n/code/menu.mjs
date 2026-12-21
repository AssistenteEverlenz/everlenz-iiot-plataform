// Menu do assistente (Code node "Monta menu", só na API oficial).
//
// Uma lista interativa do WhatsApp com o que dá para perguntar. Cada linha tem um id "q:<x>";
// o toque volta como list_reply e a entrada (entrada-oficial.mjs) troca o id pela pergunta escrita,
// que segue o caminho normal do roteador. Quem tem mais de uma cerâmica vê "Todas agora" e
// "Ranking" no lugar de "Agora" e "Paradas de hoje".
//
// Limites da Meta: até 10 linhas, título até 24 caracteres, descrição até 72, botão até 20.

export const MENU_LINHAS = {
  agora: { title: 'Como está agora', description: 'Produção, ritmo e se bate a meta hoje' },
  status: { title: 'Todas agora', description: 'Cada cerâmica: produzindo ou parada, e a meta' },
  ontem: { title: 'Como foi ontem', description: 'O dia fechado, turno a turno' },
  semana: { title: 'Resumo da semana', description: 'Total e dia a dia desde segunda' },
  mes: { title: 'Como fecha o mês', description: 'Projeção, meta e quanto falta por dia' },
  perdas: { title: 'Onde perdi produção', description: 'Paradas dos últimos 7 dias, por motivo' },
  porque: { title: 'Por que ontem variou', description: 'Ontem contra a média: paradas ou ritmo' },
  tendencia: { title: 'Tendência', description: 'Semana a semana: melhorando ou piorando' },
  turnos: { title: 'Comparar turnos', description: 'Qual turno rende mais nas últimas 2 semanas' },
  horas: { title: 'Melhores horários', description: 'As horas que mais produzem e mais param' },
  paradas: { title: 'Paradas de hoje', description: 'Uma a uma, com horário e duração' },
  ranking: { title: 'Ranking de ontem', description: 'As cerâmicas da melhor para a pior' },
};

export function montarMenu({ nome, equipamentos, para }) {
  const varias = (equipamentos || []).length > 1;
  const ids = [
    varias ? 'status' : 'agora',
    'ontem',
    'semana',
    'mes',
    'perdas',
    'porque',
    'tendencia',
    'turnos',
    'horas',
    varias ? 'ranking' : 'paradas',
  ];
  const primeiro = String(nome || '').trim().split(/\s+/)[0];
  const corpo =
    `${primeiro ? `Oi, ${primeiro}! ` : 'Oi! '}Sou o assistente de produção da Everlenz. ` +
    'Toque em *Ver perguntas* e escolha uma, ou escreva/mande um áudio do seu jeito.\n\n' +
    `Ex.: _"quanto produziu a ${varias ? (equipamentos[0] || 'cerâmica') : 'máquina'} anteontem?"_, ` +
    '_"compara segunda com terça"_, _"paradas de 10/12"_.';
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: String(para || '').split('@')[0].replace(/\D/g, ''),
    type: 'interactive',
    interactive: {
      type: 'list',
      header: { type: 'text', text: '📋 O que posso responder' },
      body: { text: corpo.slice(0, 1024) },
      footer: { text: 'Digite "menu" para ver de novo' },
      action: {
        button: 'Ver perguntas',
        sections: [
          {
            title: 'Perguntas',
            rows: ids.map((id) => ({ id: `q:${id}`, ...MENU_LINHAS[id] })),
          },
        ],
      },
    },
  };
}
