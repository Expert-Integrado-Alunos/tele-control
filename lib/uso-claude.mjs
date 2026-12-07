// T48 (pedido do dono: no topo do painel, a conta do Claude em uso e os limites de 5 horas e semanal): a leitura dos 2
// arquivos JSON que o Claude Monitor (outro programa, quando instalado) grava na pasta de logs. So leitura, so os
// limites `session` e `weekly_all`; arquivo que falta, JSON torto ou dado que nao se le = null, nunca erro (a leitura
// roda a cada volta do painel vivo: nenhuma linha de log aqui).
import fs from 'node:fs';
import path from 'node:path';

/** O arquivo do ultimo tique do Claude Monitor ({ts, pid, active: <e-mail da conta em uso>, fetched}). */
export const ARQ_TICK = 'context-tray-tick.json';
/** O arquivo das contas ({<e-mail>: {display, reset_session, reset_weekly, last_usage: {limits: [...], fetched}}}). */
export const ARQ_CONTAS = 'context-tray-accounts.json';
/** Dado mais velho que isto (last_usage.fetched) ganha o `de` (o painel mostra de quando e o dado). */
export const USO_VELHO_MS = 15 * 60 * 1000;
const MAX_CONTA = 40; // code points do nome da conta mostrado

const ehObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
// o nome numa linha (espacos e quebras viram 1 espaco), aparado e cortado em MAX_CONTA
const umaLinha = (s) => Array.from(s.replace(/\s+/g, ' ').trim()).slice(0, MAX_CONTA).join('');
// texto que o Date.parse aceita -> o instante dele (ms); senao null
const msDe = (s) => {
  if (typeof s !== 'string') return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
};
// o instante -> o ISO dele arredondado pro minuto mais proximo (30 s cravados sobem; segundos e milissegundos zerados)
const isoNoMinuto = (ms) => new Date(Math.round(ms / 60000) * 60000).toISOString();

// Um limite ({key, percent, resets_at}) -> {pct, zeraEm} | null (entrada que falta ou percent que nao e numero finito)
function limiteDe(limits, key) {
  const x = limits.find((l) => ehObjeto(l) && l.key === key);
  if (!x || typeof x.percent !== 'number' || !Number.isFinite(x.percent)) return null;
  const zera = msDe(x.resets_at);
  return { pct: Math.min(100, Math.max(0, Math.round(x.percent))), zeraEm: zera === null ? null : isoNoMinuto(zera) };
}

/**
 * T48: a conta do Claude em uso e os limites, dos 2 arquivos do Claude Monitor em `dir` -> {conta, sessao, semana, de?}
 * | null. Nunca lanca.
 * - conta = o `display` da conta `tick.active` (numa linha, aparado, ate 40); sem display de texto = a parte do e-mail
 *   antes do @ (o mesmo acerto).
 * - sessao (`session`) e semana (`weekly_all`) = {pct (0 a 100, arredondado), zeraEm (ISO do resets_at arredondado pro
 *   minuto mais proximo | null)} | null. So a sessao: sem resets_at valido, o `reset_session` da conta quando e data
 *   valida depois de agoraMs (comparado com o instante original, nao o arredondado), arredondado do mesmo jeito.
 *   Por que o minuto: o Monitor regrava o resets_at a cada leitura dele com outra fracao de segundo (medido em
 *   06/12/2026), o painel so mostra hora e minuto e o vivo compara os dados inteiros (so edita quando algo do uso muda).
 *   Por que arredondar e nao truncar: o desvio e pros 2 lados do minuto cheio (medido em 06/12/2026: 19:59:59.613038 e
 *   21:10:00.294362, 07:00:00.531858); truncado, o 19:59:59.613 virava 19:59 (o painel mostrava "zera 16:59" em vez de
 *   17:00) e a leitura seguinte com 20:00:00.2 virava 20:00: o painel trocava de hora e reeditava a toa.
 * - de = so com last_usage.fetched (segundos) mais velho que USO_VELHO_MS: o instante dele truncado no minuto (ISO).
 * - null: dir que nao e texto; arquivo que falta ou nao e JSON de objeto; tick.active que nao e texto; conta ativa fora
 *   das contas (Object.hasOwn: `__proto__` nao passa) ou que nao e objeto; sessao e semana os dois null.
 * `ler(arquivo)` -> texto (padrao: o readFileSync; teste: duble).
 */
export function lerUsoClaude({ dir, agoraMs = Date.now(), ler = (arq) => fs.readFileSync(arq, 'utf8') } = {}) {
  try {
    if (typeof dir !== 'string' || dir === '') return null;
    const json = (nome) => {
      const v = JSON.parse(ler(path.join(dir, nome)));
      return ehObjeto(v) ? v : null;
    };
    const tick = json(ARQ_TICK);
    const contas = json(ARQ_CONTAS);
    if (!tick || !contas || typeof tick.active !== 'string') return null;
    const ativa = tick.active;
    if (!Object.hasOwn(contas, ativa) || !ehObjeto(contas[ativa])) return null;
    const c = contas[ativa];
    const uso = ehObjeto(c.last_usage) ? c.last_usage : {};
    const limits = Array.isArray(uso.limits) ? uso.limits : [];
    const sessao = limiteDe(limits, 'session');
    const semana = limiteDe(limits, 'weekly_all');
    if (sessao === null && semana === null) return null;
    if (sessao !== null && sessao.zeraEm === null) {
      const reset = msDe(c.reset_session);
      if (reset !== null && reset > agoraMs) sessao.zeraEm = isoNoMinuto(reset);
    }
    const nome = typeof c.display === 'string' ? umaLinha(c.display) : '';
    const r = { conta: nome || umaLinha(ativa.split('@')[0]), sessao, semana };
    if (typeof uso.fetched === 'number' && agoraMs - uso.fetched * 1000 > USO_VELHO_MS) {
      const ms = Math.floor((uso.fetched * 1000) / 60000) * 60000;
      if (Number.isFinite(ms) && Math.abs(ms) <= 8.64e15) r.de = new Date(ms).toISOString(); // fora do Date = sem o de
    }
    return r;
  } catch {
    return null;
  }
}
