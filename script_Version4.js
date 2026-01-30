// script.js — wspólny skrypt dla stron walutowych
// działa na stronach usd.html, eur.html, gbp.html; obsługuje:
// - timeseries (exchangerate.host)
// - porównanie latest z exchangerate.host (A) i frankfurter.app (B)
// - automatyczne odświeżanie (polling), powiadomienia przeglądarkowe
// - wykres (Chart.js), tabela, rekomendacja (KUP / CZEKAJ)
// Autor: szablon (dostosowany do wymagań)

const API_A = "https://api.exchangerate.host";
const API_B = "https://api.frankfurter.app";

function $(id){ return document.getElementById(id); }
function q(sel){ return document.querySelector(sel); }

document.addEventListener('DOMContentLoaded', () => {
  // jeśli brak elementów kontrolnych — nic nie inicjujemy (np. na index.html/ calc.html)
  if (!q('#fetchBtn')) return;

  // elementy UI
  const baseInput = $('base');
  const targetInput = $('target');
  const startInput = $('start');
  const endInput = $('end');
  const fetchBtn = $('fetchBtn');
  const pollInput = $('pollInterval');
  const togglePollBtn = $('togglePoll');
  const smaInput = $('smaPeriod');

  const currentRateEl = $('currentRate');
  const rateDateEl = $('rateDate');
  const exchangeAEl = $('exchangeA');
  const exchangeBEl = $('exchangeB');
  const diffEl = $('diff');
  const diffTimeEl = $('diffTime');
  const recEl = $('recommendation');
  const recExplainEl = $('recExplain');
  const tableBody = document.querySelector('#ratesTable tbody');
  const chartCanvas = document.getElementById('ratesChart');

  let chart = null;
  let pollId = null;

  // domyślne daty (ostatnie 30 dni)
  (function setDefaultDates(){
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 30);
    endInput.value = end.toISOString().slice(0,10);
    startInput.value = start.toISOString().slice(0,10);

    // jeśli body ma data-currency -> ustaw target
    const pageCurrency = document.body.dataset.currency;
    if (pageCurrency) targetInput.value = pageCurrency.toUpperCase();
  })();

  fetchBtn.addEventListener('click', () => {
    const base = baseInput.value.trim().toUpperCase();
    const target = targetInput.value.trim().toUpperCase();
    if (!startInput.value || !endInput.value) { alert('Wybierz zakres dat'); return; }
    loadHistoricalAndSummary(base, target, startInput.value, endInput.value);
  });

  togglePollBtn.addEventListener('click', () => {
    if (pollId) stopPolling(); else startPolling();
  });

  async function loadHistoricalAndSummary(base, target, start, end){
    try {
      fetchBtn.disabled = true; fetchBtn.textContent = 'Ładowanie...';

      // historyczne dane (exchangerate.host timeseries)
      const tsUrl = `${API_A}/timeseries?start_date=${start}&end_date=${end}&base=${encodeURIComponent(base)}&symbols=${encodeURIComponent(target)}`;
      const tsRes = await fetch(tsUrl);
      if (!tsRes.ok) throw new Error('Błąd pobierania danych historycznych');
      const tsJson = await tsRes.json();
      const ratesObj = tsJson.rates || {};
      const dataArr = Object.keys(ratesObj).sort().map(d => ({ date: d, rate: ratesObj[d][target] }));

      renderTable(dataArr);
      renderChart(dataArr, parseInt(smaInput.value || '7',10));

      // latest z A (exchangerate.host)
      const latestA = await fetchLatestA(base, target).catch(()=>null);
      const latestB = await fetchLatestB(base, target).catch(()=>null);

      const rateA = latestA?.rates?.[target] ?? null;
      const rateB = latestB?.rates?.[target] ?? null;
      const dateA = latestA?.date ?? null;
      const dateB = latestB?.date ?? null;

      currentRateEl.textContent = rateA ? `${rateA.toFixed(6)} ${target}/${base}` : '—';
      rateDateEl.textContent = dateA ? `Data: ${dateA}` : '';

      exchangeAEl.textContent = `A (exchangerate.host): ${rateA ? rateA.toFixed(6) : '—'}`;
      exchangeBEl.textContent = `B (frankfurter.app): ${rateB ? rateB.toFixed(6) : '—'}`;

      if (rateA != null && rateB != null) {
        const abs = rateA - rateB;
        const pct = abs / ((Math.abs(rateA) + Math.abs(rateB)) / 2) * 100;
        diffEl.textContent = `${abs >= 0 ? '+' : ''}${abs.toFixed(6)} (${pct >= 0 ? '+' : ''}${pct.toFixed(3)}%)`;
        diffTimeEl.textContent = `A: ${dateA || '-'} | B: ${dateB || '-'}`;
        diffEl.style.color = abs > 0 ? getComputedStyle(document.documentElement).getPropertyValue('--green') : (abs < 0 ? getComputedStyle(document.documentElement).getPropertyValue('--red') : getComputedStyle(document.documentElement).getPropertyValue('--gold-weak'));
      } else {
        diffEl.textContent = '—';
        diffTimeEl.textContent = '';
      }

      // rekomendacja wg algorytmu (porównanie ostatnich 2 dni z historycznych)
      if (dataArr.length >= 2) {
        const last = dataArr[dataArr.length-1].rate;
        const prev = dataArr[dataArr.length-2].rate;
        if (last < prev) {
          recEl.textContent = 'CZEKAJ';
          recExplainEl.textContent = 'Trend spadkowy (dziś < wczoraj)';
          recEl.style.color = getComputedStyle(document.documentElement).getPropertyValue('--red');
        } else if (last > prev) {
          recEl.textContent = 'KUP';
          recExplainEl.textContent = 'Trend wzrostowy (dziś > wczoraj)';
          recEl.style.color = getComputedStyle(document.documentElement).getPropertyValue('--green');
          notify(`Rekomendacja: KUP ${target}/${base}`, `Kurs: ${rateA ? rateA.toFixed(6) : '-'} — trend wzrostowy`);
        } else {
          recEl.textContent = 'BRAK';
          recExplainEl.textContent = 'Brak zmiany';
          recEl.style.color = '';
        }
      }

    } catch (e) {
      console.error(e);
      alert('Błąd: ' + (e.message || e));
    } finally {
      fetchBtn.disabled = false; fetchBtn.textContent = 'Pobierz';
    }
  }

  function renderTable(dataArr){
    tableBody.innerHTML = '';
    for (let i = dataArr.length-1; i >= 0; i--) {
      const r = dataArr[i];
      const tr = document.createElement('tr');
      const td1 = document.createElement('td'); td1.textContent = r.date;
      const td2 = document.createElement('td'); td2.textContent = (r.rate != null) ? r.rate.toFixed(6) : '—';
      tr.appendChild(td1); tr.appendChild(td2); tableBody.appendChild(tr);
    }
  }

  function renderChart(dataArr, smaPeriod){
    const labels = dataArr.map(x=>x.date);
    const rates = dataArr.map(x=>x.rate);
    // SMA
    const sma = simpleMovingAverage(rates, smaPeriod);
    const smaAligned = new Array(labels.length - sma.length).fill(null).concat(sma);

    const ctx = chartCanvas.getContext('2d');
    if (chart) chart.destroy();
    chart = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          { label: 'Kurs', data: rates, borderColor: '#c9a84d', backgroundColor: 'rgba(201,168,77,0.06)', tension: 0.12, pointRadius: 2 },
          { label: `SMA(${smaPeriod})`, data: smaAligned, borderColor: '#8b6f2f', backgroundColor: 'rgba(139,111,47,0.03)', tension: 0.12, pointRadius: 0, borderDash: [6,4] }
        ]
      },
      options: {
        responsive: true,
        scales: {
          x: { ticks: { color: '#bfb6a8' } },
          y: { ticks: { color: '#bfb6a8' } }
        },
        plugins: { legend: { labels: { color: '#e6d9a9' } } }
      }
    });
  }

  function simpleMovingAverage(values, period){
    const res = [];
    for (let i=0;i<values.length;i++){
      if (i+1 < period || values[i]==null) continue;
      let sum=0, cnt=0;
      for (let j=i; j>i-period; j--){
        const v = values[j];
        if (v==null) continue;
        sum += v; cnt++;
      }
      res.push(cnt? sum/cnt : null);
    }
    return res;
  }

  async function fetchLatestA(base, target){
    const url = `${API_A}/latest?base=${encodeURIComponent(base)}&symbols=${encodeURIComponent(target)}`;
    const res = await fetch(url);
    if(!res.ok) throw new Error('A fetch failed');
    return res.json();
  }
  async function fetchLatestB(base, target){
    const url = `${API_B}/latest?from=${encodeURIComponent(base)}&to=${encodeURIComponent(target)}`;
    const res = await fetch(url);
    if(!res.ok) throw new Error('B fetch failed');
    return res.json();
  }

  // polling (realtime)
  function startPolling(){
    const sec = Math.max(5, parseInt(pollInput.value || '15',10));
    // immediate run for current page settings
    triggerCompareOnce();
    pollId = setInterval(triggerCompareOnce, sec * 1000);
    togglePollBtn.textContent = 'Stop';
    togglePollBtn.classList.remove('btn-outline-gold');
    togglePollBtn.classList.add('btn-gold');
  }
  function stopPolling(){
    if (pollId) clearInterval(pollId);
    pollId = null;
    togglePollBtn.textContent = 'Start';
    togglePollBtn.classList.remove('btn-gold');
    togglePollBtn.classList.add('btn-outline-gold');
  }

  async function triggerCompareOnce(){
    const base = baseInput.value.trim().toUpperCase();
    const target = targetInput.value.trim().toUpperCase();
    try {
      const [aRes, bRes] = await Promise.allSettled([fetchLatestA(base,target), fetchLatestB(base,target)]);
      const a = (aRes.status === 'fulfilled') ? aRes.value : null;
      const b = (bRes.status === 'fulfilled') ? bRes.value : null;
      const rateA = a?.rates?.[target] ?? null;
      const rateB = b?.rates?.[target] ?? null;
      const dateA = a?.date ?? null;
      const dateB = b?.date ?? null;

      exchangeAEl.textContent = `A (exchangerate.host): ${rateA ? rateA.toFixed(6) : '—'}`;
      exchangeBEl.textContent = `B (frankfurter.app): ${rateB ? rateB.toFixed(6) : '—'}`;

      if (rateA != null && rateB != null) {
        const abs = rateA - rateB;
        const pct = abs / ((Math.abs(rateA) + Math.abs(rateB)) / 2) * 100;
        diffEl.textContent = `${abs >= 0 ? '+' : ''}${abs.toFixed(6)} (${pct >= 0 ? '+' : ''}${pct.toFixed(3)}%)`;
        diffEl.style.color = abs > 0 ? getComputedStyle(document.documentElement).getPropertyValue('--green') : (abs < 0 ? getComputedStyle(document.documentElement).getPropertyValue('--red') : getComputedStyle(document.documentElement).getPropertyValue('--gold-weak'));
        diffTimeEl.textContent = `A: ${dateA || '-'} | B: ${dateB || '-'}`;

        // prosty próg powiadomień: jeśli różnica procentowa > 0.3% -> powiadom
        if (Math.abs(pct) > 0.3) {
          notify(`Duża różnica: ${pct.toFixed(3)}%`, `${base}/${target}: ${rateA.toFixed(6)} vs ${rateB.toFixed(6)}`);
        }
      } else {
        diffEl.textContent = '—';
      }
      // aktualizuj currentRate tylko jeśli mamy A
      if (rateA != null) {
        currentRateEl.textContent = `${rateA.toFixed(6)} ${target}/${base}`;
        rateDateEl.textContent = dateA ? `Data: ${dateA}` : '';
      }
    } catch(e) {
      console.error('compare error', e);
    }
  }

  // powiadomienia przeglądarkowe
  function notify(title, body){
    if (!("Notification" in window)) return;
    if (Notification.permission === "granted") {
      const n = new Notification(title, { body });
      setTimeout(()=>n.close(),8000);
    } else if (Notification.permission !== "denied") {
      Notification.requestPermission().then(p => {
        if (p === 'granted') {
          const n = new Notification(title, { body });
          setTimeout(()=>n.close(),8000);
        }
      });
    }
  }

  // stop/start helpers
  function startPollingIfWanted(){
    // nic nie robi — polling startuje po naciśnięciu przycisku
  }

  // expose some actions to UI
  window.runCompareOnce = triggerCompareOnce;

  // automatyczne ładowanie historycznych po otwarciu
  fetchBtn.click();
});