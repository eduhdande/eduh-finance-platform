const API_BASE = '';
const currencies = { KES: { symbol: 'KSh', rate: 1 }, USD: { symbol: '$', rate: 0.0077 }, EUR: { symbol: '€', rate: 0.0071 }, GBP: { symbol: '£', rate: 0.0061 } };
const budget = 85000;
let token = localStorage.getItem('ledgerly-token');
let currentUser = null;
let transactions = [];
let currency = localStorage.getItem('ledgerly-currency') || 'KES';
let cashflowChart, expenseChart;
const $ = selector => document.querySelector(selector);
const OFFLINE_QUEUE_KEY = 'ledgerly-offline-transactions';
function readOfflineQueue() { try { return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]'); } catch (error) { return []; } }
function writeOfflineQueue(queue) { localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue)); }
function queueOfflineTransaction(options) { const payload = JSON.parse(options.body || '{}'); const transaction = { id: `offline-${Date.now()}-${Math.random().toString(36).slice(2)}`, ...payload, is_synced: false }; writeOfflineQueue([...readOfflineQueue(), transaction]); return transaction; }

async function api(path, options = {}) {
  if (!navigator.onLine && path === '/api/transactions' && options.method === 'POST') return queueOfflineTransaction(options);
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) } });
  } catch (error) {
    throw new Error('Unable to connect to server. Check your internet connection.');
  }
  const rawResponse = await response.text();
  let data = {};
  try { data = rawResponse ? JSON.parse(rawResponse) : {}; } catch (error) { data = {}; }
  const detail = typeof data.detail === 'string' ? data.detail : '';
  const accountMissing = detail.toLowerCase().includes('user account not found');
  if (!response.ok) {
    if (token && (response.status === 401 || (response.status === 404 && accountMissing))) {
      expireSession();
      throw new Error('Session expired. Please log in again.');
    }
    const requestError = new Error(detail || 'Something went wrong.');
    requestError.status = response.status;
    requestError.url = response.url || `${API_BASE}${path}`;
    requestError.rawResponse = rawResponse;
    throw requestError;
  }
  return data;
}
function money(value, compact = false) { const config = currencies[currency]; const converted = value * config.rate; const formatted = new Intl.NumberFormat(currency === 'KES' ? 'en-KE' : 'en-US', { maximumFractionDigits: compact ? 0 : 2, notation: compact ? 'compact' : 'standard' }).format(converted); return `${config.symbol} ${formatted}`; }
function formatDate(date) { return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' }).format(new Date(`${date}T00:00:00`)); }
function totals() { return transactions.reduce((result, item) => { result[item.type] += Number(item.amount); return result; }, { income: 0, expense: 0 }); }
function initials(name) { return name.split(' ').map(part => part[0]).slice(0, 2).join('').toUpperCase(); }
function setAuthError(id, message = '') { const element = $(id); element.textContent = message; element.classList.toggle('visible', Boolean(message)); }
function markInvalid(...ids) { ids.forEach(id => $(`#${id}`).classList.add('invalid')); }
function clearInvalid(...ids) { ids.forEach(id => $(`#${id}`).classList.remove('invalid')); }
function showAuth(view = 'login') { $('#authScreen').classList.remove('hidden'); $('#appShell').classList.add('hidden'); document.querySelectorAll('.auth-tab').forEach(tab => tab.classList.toggle('active', tab.dataset.authView === view)); $('#loginView').classList.toggle('hidden', view !== 'login'); $('#signupView').classList.toggle('hidden', view !== 'signup'); }
function showDashboard() { $('#authScreen').classList.add('hidden'); $('#appShell').classList.remove('hidden'); }
function expireSession() { token = null; currentUser = null; transactions = []; localStorage.removeItem('ledgerly-token'); sessionStorage.removeItem('ledgerly-token'); showAuth('login'); showToast('Session expired. Please log in again.'); }
function setUser(user) { currentUser = user; const userInitials = initials(user.full_name); ['headerAvatar', 'sidebarAvatar'].forEach(id => { $(`#${id}`).textContent = userInitials; }); $('#headerName').textContent = user.full_name.split(' ')[0]; $('#headerUserName').textContent = user.full_name; $('#sidebarUserName').textContent = user.full_name; }
async function authenticate(path, payload) { const result = await api(path, { method: 'POST', body: JSON.stringify(payload) }); token = result.access_token; localStorage.setItem('ledgerly-token', token); sessionStorage.removeItem('ledgerly-token'); await loadDashboard(); }
async function loadDashboard() { const [user, ledger] = await Promise.all([api('/api/me'), api('/api/transactions')]); setUser(user); const queued = readOfflineQueue(); transactions = [...queued, ...ledger]; showDashboard(); render(); calculateInvestment(); calculateLoan(); }
function renderMetrics() { const { income, expense } = totals(); $('#balanceValue').textContent = money(635480 + income - expense - 285000 + 42000 + 12650 + 4850 + 7200 + 3200 - 45000); $('#incomeValue').textContent = money(income, true); $('#expenseValue').textContent = money(expense, true); const savings = income - expense; $('#savingsValue').textContent = money(savings, true); $('#targetValue').textContent = money(120000, true); const progress = Math.min(100, Math.max(0, savings / 120000 * 100)); $('#targetPercent').textContent = `${Math.round(progress)}%`; $('#savingsProgress').style.width = `${progress}%`; $('#donutTotal').textContent = money(expense, true); }
function renderTransactions() { const query = $('#searchInput').value.toLowerCase(); const type = $('#filterType').value; const category = $('#filterCategory').value; const filtered = transactions.filter(item => (type === 'all' || item.type === type) && (category === 'all' || item.category === category) && item.description.toLowerCase().includes(query)); $('#transactionRows').innerHTML = filtered.map(item => `<tr><td><div class="transaction-name"><span class="transaction-icon">${item.type === 'income' ? '↙' : '↗'}</span>${item.description}</div></td><td><span class="category-pill">${item.category}</span></td><td class="date-cell">${formatDate(item.date)}</td><td class="align-right amount ${item.type}">${item.type === 'income' ? '+' : '-'}${money(item.amount)}</td></tr>`).join(''); $('#emptyState').style.display = filtered.length ? 'none' : 'block'; }
function renderBudget() { const spent = totals().expense; const percentage = Math.min(100, spent / budget * 100); $('#budgetLabel').textContent = `${Math.round(percentage)}% of your monthly limit used`; $('#budgetSpent').textContent = money(spent, true); $('#budgetLimit').textContent = money(budget, true); $('#budgetRemaining').textContent = spent > budget ? `${money(spent - budget, true)} over` : `${money(budget - spent, true)} remaining`; $('#budgetProgress').style.width = `${percentage}%`; $('#budgetProgress').style.background = spent > budget ? 'var(--red)' : 'var(--green)'; $('#budgetStatus').textContent = spent > budget ? 'Over budget' : 'On track'; $('#budgetStatus').style.color = spent > budget ? 'var(--red)' : 'var(--green)'; $('#budgetStatus').style.background = spent > budget ? '#4a2633' : 'var(--green-soft)'; }
function renderCharts() { const { income, expense } = totals(); const monthly = { May: [240000, 62000], June: [260000, 74000], July: [310000, 68000], August: [income, expense] }; const chartText = '#94a3b8'; if (cashflowChart) cashflowChart.destroy(); cashflowChart = new Chart($('#cashflowChart'), { type: 'bar', data: { labels: Object.keys(monthly), datasets: [{ label: 'Income', data: Object.values(monthly).map(v => v[0] * currencies[currency].rate), backgroundColor: '#10b981', borderRadius: 4, barPercentage: .52 }, { label: 'Expenses', data: Object.values(monthly).map(v => v[1] * currencies[currency].rate), backgroundColor: '#fb7185', borderRadius: 4, barPercentage: .52 }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => ` ${money(context.raw / currencies[currency].rate)}` } } }, scales: { x: { grid: { display: false }, ticks: { color: chartText, font: { size: 10 } } }, y: { grid: { color: 'rgba(148,163,184,.1)' }, ticks: { color: chartText, font: { size: 10 }, callback: value => money(value / currencies[currency].rate, true) } } } } }); const categories = {}; transactions.filter(item => item.type === 'expense').forEach(item => { categories[item.category] = (categories[item.category] || 0) + Number(item.amount); }); const names = Object.keys(categories); const colors = ['#10b981', '#60a5fa', '#fb923c', '#c084fc', '#f43f5e', '#facc15']; if (expenseChart) expenseChart.destroy(); expenseChart = new Chart($('#expenseChart'), { type: 'doughnut', data: { labels: names, datasets: [{ data: names.map(name => categories[name] * currencies[currency].rate), backgroundColor: colors, borderWidth: 0, hoverOffset: 5 }] }, options: { cutout: '73%', plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => ` ${money(context.raw / currencies[currency].rate)}` } } } } }); $('#categoryList').innerHTML = names.map((name, index) => `<div><i style="background:${colors[index % colors.length]}"></i>${name}<b>${expense ? Math.round(categories[name] / expense * 100) : 0}%</b></div>`).join(''); }
function render() { renderMetrics(); renderTransactions(); renderBudget(); renderCharts(); }
function calculateInvestment() { const principal = Number($('#principal').value) || 0, deposit = Number($('#monthlyDeposit').value) || 0, rate = (Number($('#interestRate').value) || 0) / 100 / 12, months = (Number($('#investmentYears').value) || 0) * 12; const future = rate ? principal * Math.pow(1 + rate, months) + deposit * ((Math.pow(1 + rate, months) - 1) / rate) : principal + deposit * months; $('#investmentResult').textContent = money(future); $('#investmentBreakdown').textContent = `${money(principal + deposit * months)} contributed · ${money(future - principal - deposit * months)} estimated growth`; }
function calculateLoan() { const principal = Number($('#loanAmount').value) || 0, rate = (Number($('#loanRate').value) || 0) / 100 / 12, months = (Number($('#loanYears').value) || 0) * 12; const payment = rate ? principal * rate * Math.pow(1 + rate, months) / (Math.pow(1 + rate, months) - 1) : principal / months; $('#monthlyPayment').textContent = money(payment); $('#totalInterest').textContent = money(payment * months - principal); }
function showToast(message) { const toast = $('#toast'); toast.textContent = message; toast.classList.add('show'); setTimeout(() => toast.classList.remove('show'), 2600); }
async function logout() { try { await api('/api/logout', { method: 'POST' }); } catch (error) { console.warn(error.message); } token = null; currentUser = null; localStorage.removeItem('ledgerly-token'); sessionStorage.removeItem('ledgerly-token'); showAuth(); }

document.querySelectorAll('.auth-tab').forEach(tab => tab.addEventListener('click', () => showAuth(tab.dataset.authView)));
$('#loginForm').addEventListener('submit', async event => { event.preventDefault(); const email = $('#loginEmail').value.trim(); const password = $('#loginPassword').value; setAuthError('#loginError'); clearInvalid('loginEmail', 'loginPassword'); if (!email || !password) { setAuthError('#loginError', 'Please enter both email and password.'); markInvalid(...(!email ? ['loginEmail'] : []), ...(!password ? ['loginPassword'] : [])); return; } try { await authenticate('/api/login', { email, password }); } catch (error) { if (error.status !== undefined) console.log('Login request failed:', { status: error.status, url: error.url, rawResponse: error.rawResponse }); setAuthError('#loginError', error.message); markInvalid(error.message.includes('email') ? 'loginEmail' : 'loginPassword'); } });
$('#signupForm').addEventListener('submit', async event => { event.preventDefault(); setAuthError('#signupError'); if ($('#signupPassword').value !== $('#signupConfirm').value) return setAuthError('#signupError', 'Passwords do not match.'); try { await authenticate('/api/register', { full_name: $('#signupName').value, email: $('#signupEmail').value, password: $('#signupPassword').value }); } catch (error) { setAuthError('#signupError', error.message); } });
$('#forgotPassword').addEventListener('click', () => { $('#resetModal').classList.remove('hidden'); $('#resetEmail').value = $('#loginEmail').value; $('#resetEmail').focus(); });
$('#closeReset').addEventListener('click', () => { $('#resetModal').classList.add('hidden'); setAuthError('#resetError'); clearInvalid('resetEmail'); });
$('#resetModal').addEventListener('click', event => { if (event.target.id === 'resetModal') $('#closeReset').click(); });
$('#resetForm').addEventListener('submit', async event => { event.preventDefault(); const email = $('#resetEmail').value.trim(); setAuthError('#resetError'); clearInvalid('resetEmail'); if (!email) { setAuthError('#resetError', 'Please enter your email address.'); markInvalid('resetEmail'); return; } try { const result = await api('/api/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }); setAuthError('#resetError', result.message); } catch (error) { setAuthError('#resetError', error.message); markInvalid('resetEmail'); } });
$('#currencySelect').value = currency; $('#currencySelect').addEventListener('change', event => { currency = event.target.value; localStorage.setItem('ledgerly-currency', currency); render(); calculateInvestment(); calculateLoan(); showToast(`Currency changed to ${currency}`); });
['searchInput', 'filterType', 'filterCategory'].forEach(id => $(`#${id}`).addEventListener(id === 'searchInput' ? 'input' : 'change', renderTransactions));
$('#openTransaction').addEventListener('click', () => { $('#transactionModal').classList.add('open'); $('#transactionDate').value = new Date().toISOString().slice(0, 10); $('#transactionDescription').focus(); }); $('#closeTransaction').addEventListener('click', () => $('#transactionModal').classList.remove('open')); $('#transactionModal').addEventListener('click', event => { if (event.target.id === 'transactionModal') event.target.classList.remove('open'); });
$('#transactionForm').addEventListener('submit', async event => { event.preventDefault(); try { const transaction = await api('/api/transactions', { method: 'POST', body: JSON.stringify({ description: $('#transactionDescription').value, amount: Number($('#transactionAmount').value), date: $('#transactionDate').value, category: $('#transactionCategory').value, type: $('#transactionType').value }) }); transactions.unshift(transaction); event.target.reset(); $('#transactionModal').classList.remove('open'); render(); showToast(transaction.is_synced === false ? 'Saved offline. Will sync when you reconnect.' : 'Transaction saved securely'); } catch (error) { showToast(error.message); } });
$('#calculateInvestment').addEventListener('click', calculateInvestment); $('#calculateLoan').addEventListener('click', calculateLoan); $('#menuToggle').addEventListener('click', () => $('#sidebar').classList.toggle('open')); document.querySelectorAll('.nav-item').forEach(link => link.addEventListener('click', () => $('#sidebar').classList.remove('open'))); $('#logoutButton').addEventListener('click', logout); $('#sidebarLogout').addEventListener('click', logout);
document.addEventListener('DOMContentLoaded', async () => { if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {}); token = localStorage.getItem('ledgerly-token'); updateBackendStatus(); if (!token) return showAuth(); try { await loadDashboard(); await syncOfflineTransactions(); } catch (error) { if (error.message !== 'Session expired. Please log in again.') expireSession(); } });
window.addEventListener('online', () => { updateBackendStatus(); syncOfflineTransactions(); });

function updateBackendStatus() { api('/').then(() => { $('#backendStatus').className = 'backend-status live'; $('#backendStatus span').textContent = 'Live'; }).catch(() => { $('#backendStatus').className = 'backend-status disconnected'; $('#backendStatus span').textContent = 'Disconnected'; }); }

async function syncOfflineTransactions() {
  if (!navigator.onLine || !token) return;
  const queue = readOfflineQueue();
  for (const queued of queue) {
    try {
      const { id, is_synced, ...payload } = queued;
      const synced = await api('/api/transactions', { method: 'POST', body: JSON.stringify(payload) });
      transactions = transactions.map(item => item.id === id ? synced : item);
      writeOfflineQueue(readOfflineQueue().filter(item => item.id !== id));
    } catch (error) {
      return;
    }
  }
  render();
}

const originalRenderTransactions = renderTransactions;
renderTransactions = function() {
  originalRenderTransactions();
  const query = $('#searchInput').value.toLowerCase();
  const type = $('#filterType').value;
  const category = $('#filterCategory').value;
  const visible = transactions.filter(item => (type === 'all' || item.type === type) && (category === 'all' || item.category === category) && item.description.toLowerCase().includes(query));
  document.querySelectorAll('#transactionRows tr').forEach((row, index) => {
    const actionCell = document.createElement('td');
    actionCell.className = 'align-right';
    actionCell.innerHTML = `<button class="delete-button" data-transaction-id="${visible[index].id}" aria-label="Delete ${visible[index].description}">Delete</button>`;
    row.appendChild(actionCell);
  });
};

$('#transactionRows').addEventListener('click', async event => {
  const button = event.target.closest('.delete-button');
  if (!button) return;
  button.disabled = true;
  try {
    await api(`/api/transactions/${button.dataset.transactionId}`, { method: 'DELETE' });
    transactions = transactions.filter(item => String(item.id) !== button.dataset.transactionId);
    render();
    showToast('Transaction deleted');
  } catch (error) {
    button.disabled = false;
    showToast(error.message);
  }
});
