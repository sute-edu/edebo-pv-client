import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal, bindPersonLinks } from './ui-components.js';
export { renderGrantsModule } from './module-grants.js';

const AID_STEPS = [
  'Усі отримувачі (Кат. 1–4)',
  'Готові до виплати (РНОКПП + IBAN ✓)',
  'Потребують уточнення реквізитів (без IBAN / РНОКПП)',
  'Виплату призупинено / Вибули'
];

const DEFAULT_AID_MONTHLY = 1000;
const DEFAULT_USER_NAME = 'Ісіков Ярослав Андрійович';
const IBAN_REGEX = /^UA\d{27}$/;

function personName(p) {
  return p ? [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') : '—';
}

function statusBadge(flag) {
  return `<span class="status-icon ${flag ? '' : 'off'}">${flag ? '✓' : '–'}</span>`;
}

function formatDateUA(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function formatMoney(val) {
  const num = Number(val || 0);
  if (Number.isNaN(num)) return '0,00';
  return num.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function calcDaysSince(dateStr) {
  if (!dateStr) return 0;
  const start = new Date(dateStr);
  if (Number.isNaN(start.getTime())) return 0;
  start.setHours(0, 0, 0, 0);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.max(0, Math.floor((now - start) / 86400000));
}

function normalizeIban(val) {
  return String(val || '').replace(/\s+/g, '').toUpperCase();
}

function isValidIban(val) {
  return IBAN_REGEX.test(normalizeIban(val));
}

function isValidRnokppForAid(person) {
  if (!person) return false;
  return person.rnokpp_status === 'ВАЛІДНИЙ' || person.rnokpp_refusal === true;
}

async function logAudit(actionType, recordId, newValue, kepUsed = false) {
  try {
    await insertRow('audit_logs', {
      module_name: 'consumer_aid',
      record_id: String(recordId),
      action_type: actionType,
      new_value: newValue,
      user_full_name: DEFAULT_USER_NAME,
      kep_signature_used: kepUsed
    });
  } catch {
    // Журнал аудиту не блокує основну операцію
  }
}

async function safeFetchTable(table, orderBy = 'id', ascending = false) {
  try {
    const { data, error } = await supabase.from(table).select('*').order(orderBy, { ascending });
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

function openDocExportWindow(title, htmlContent, docFileName) {
  const win = window.open('', '_blank', 'width=1024,height=840');
  if (!win) {
    alert('Дозвольте спливаючі вікна у браузері для перегляду та друку документа.');
    return;
  }
  const safeName = docFileName.replace(/[^\w\u0400-\u04FF.-]+/g, '_');
  const toolbar = `
    <div class="no-print" style="position:sticky;top:0;z-index:100;background:#e0f7fa;border-bottom:1px solid #00acc1;padding:8px 14px;display:flex;gap:8px;justify-content:flex-end;font-family:Roboto,Arial,sans-serif;">
      <button type="button" onclick="window.print()" style="background:#00bcd4;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ДРУКУВАТИ / ЗБЕРЕГТИ PDF</button>
      <button type="button" id="btn-export-doc" style="background:#00acc1;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ЗАВАНТАЖИТИ .DOC</button>
      <button type="button" onclick="window.close()" style="background:#757575;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ЗАКРИТИ</button>
    </div>`;
  const script = `
    <script>
      document.getElementById('btn-export-doc').addEventListener('click', function () {
        var clone = document.documentElement.cloneNode(true);
        var tb = clone.querySelector('.no-print');
        if (tb) tb.remove();
        var sc = clone.querySelectorAll('script');
        sc.forEach(function (s) { s.remove(); });
        var docHtml = '<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' + clone.innerHTML + '</html>';
        var blob = new Blob(['\\ufeff', docHtml], { type: 'application/msword;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = '${safeName}.doc';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
    <\/script>`;

  const finalHtml = htmlContent
    .replace('<body>', `<body>${toolbar}`)
    .replace('</body>', `${script}</body>`);

  win.document.open();
  win.document.write(finalHtml);
  win.document.close();
  win.document.title = title;
}

/**
 * Підмодуль 2. «Споживча допомога» (#consumer-aid)
 * Постанова КМУ № 1628 (у редакції від 20.05.2026 р. № 635):
 * контроль РНОКПП, 29-значного IBAN, автоконтроль відвідуваності та статусу,
 * формування щомісячної виплатної відомості ПФВ.
 */
export async function renderConsumerAidModule(workspace) {
  const pageTitle = 'Споживча допомога';

  const now = new Date();
  let selectedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let activeStep = 0;
  let hideInactive = true;
  let searchQuery = '';
  let statusNotice = '';

  let grants = [];
  let students = [];
  let persons = [];
  let privs = [];
  let attendance = [];

  async function loadData() {
    const [grData, sRes, pRes, prRes, attData] = await Promise.all([
      safeFetchTable('grants_finances', 'id', false),
      supabase.from('students_pv').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('privileged_categories').select('*'),
      safeFetchTable('attendance_records', 'lesson_date', true)
    ]);
    grants = grData;
    students = sRes.data || [];
    persons = pRes.data || [];
    privs = prRes.data || [];
    attendance = attData;
  }

  function hasConfirmedCategory1to4(personId, categoryCode) {
    const code = Number(categoryCode);
    if (code < 1 || code > 4) return false;
    return privs.some(pr =>
      Number(pr.person_id) === Number(personId) &&
      Number(pr.category_code) === code &&
      pr.is_confirmed === true
    );
  }

  function evaluateAutoControl(student, grant) {
    const manualStatus = String(grant.consumer_aid_status || 'Активна');
    if (manualStatus === 'Виплату призупинено') {
      return { suspended: true, reason: grant.pfv_notes || 'Призупинено фахівцем ПФВ', auto: false };
    }
    if (!student) {
      return { suspended: true, reason: 'Картка слухача відсутня', auto: true };
    }
    if (student.status === 'Відраховано' || student.status === 'Скасовано') {
      return { suspended: true, reason: `Статус: ${student.status}`, auto: true };
    }
    const stuAtt = attendance.filter(r => Number(r.student_id) === Number(student.id));
    const hasPresent = stuAtt.some(r => r.status === 'Я');
    const hasAbsent = stuAtt.some(r => r.status === 'Н/Я');
    const overdue10 = student.actual_attendance_started !== true && calcDaysSince(student.study_start_date) > 10;

    if (overdue10) {
      return { suspended: true, reason: 'Не приступив (> 10 дн.)', auto: true };
    }
    if (!hasPresent && hasAbsent) {
      return { suspended: true, reason: 'Відсутня явка «Я» при пропусках «Н/Я»', auto: true };
    }
    return { suspended: false, reason: '', auto: false };
  }

  function buildEnrichedRows() {
    const sMap = new Map(students.map(s => [Number(s.id), s]));
    const pMap = new Map(persons.map(p => [Number(p.id), p]));

    return grants
      .filter(g => {
        const s = sMap.get(Number(g.student_id));
        if (!s) return g.consumer_aid_eligible === true;
        const cat = Number(s.category_code);
        return g.consumer_aid_eligible === true || (s.study_form === 'Денна' && String(s.funding_source || '').includes('фізичних') && cat >= 1 && cat <= 4);
      })
      .map(g => {
        const student = sMap.get(Number(g.student_id)) || null;
        const person = student ? (pMap.get(Number(student.person_id)) || null) : null;
        const rnokppOk = isValidRnokppForAid(person);
        const ibanNorm = normalizeIban(g.student_iban);
        const ibanOk = isValidIban(ibanNorm);
        const ctrl = evaluateAutoControl(student, g);
        const ready = rnokppOk && ibanOk && !ctrl.suspended;
        const needsRequisites = !ctrl.suspended && (!rnokppOk || !ibanOk);

        return {
          ...g,
          _student: student,
          _person: person,
          _fullName: personName(person),
          _groupCode: student?.group_code || '—',
          _category: student?.category_code || '—',
          _rnokppOk: rnokppOk,
          _ibanNorm: ibanNorm,
          _ibanOk: ibanOk,
          _suspended: ctrl.suspended,
          _suspendReason: ctrl.reason,
          _autoSuspended: ctrl.auto,
          _ready: ready,
          _needsRequisites: needsRequisites,
          _monthly: Number(g.consumer_aid_monthly ?? DEFAULT_AID_MONTHLY),
          _paidTotal: Number(g.consumer_aid_paid_total ?? 0),
          active: !ctrl.suspended
        };
      });
  }

  /** Синхронізація отримувачів споживчої допомоги (Кат. 1–4, денна, контракт) */
  async function syncRecipients() {
    const byStudentId = new Map(grants.map(g => [Number(g.student_id), g]));
    let created = 0;
    let updated = 0;

    for (const s of students) {
      if (s.study_form !== 'Денна') continue;
      if (!String(s.funding_source || '').includes('фізичних')) continue;
      const cat = Number(s.category_code);
      if (!hasConfirmedCategory1to4(s.person_id, cat)) continue;

      const existing = byStudentId.get(Number(s.id));
      if (!existing) {
        const inserted = await insertRow('grants_finances', {
          student_id: s.id,
          grant_monthly_rate: 3000,
          grant_total_amount: 3000 * Number(s.duration_months || 6),
          diia_status: 'Очікує сертифікат Дії',
          consumer_aid_eligible: true,
          consumer_aid_monthly: DEFAULT_AID_MONTHLY,
          consumer_aid_paid_total: 0,
          consumer_aid_status: 'Активна'
        });
        await logAudit('SYNC_AID_CREATE', inserted.id, `Створено запис споживчої допомоги для слухача ID ${s.id}`);
        created++;
      } else if (existing.consumer_aid_eligible !== true || !existing.consumer_aid_monthly) {
        await updateRow('grants_finances', existing.id, {
          consumer_aid_eligible: true,
          consumer_aid_monthly: Number(existing.consumer_aid_monthly) || DEFAULT_AID_MONTHLY
        });
        await logAudit('SYNC_AID_UPDATE', existing.id, `Оновлено право на споживчу допомогу для запису ID ${existing.id}`);
        updated++;
      }
    }

    statusNotice = (created > 0 || updated > 0)
      ? `Синхронізацію завершено: додано ${created}, оновлено ${updated} записів.`
      : 'Синхронізацію завершено: усі отримувачі (Кат. 1–4, денна, контракт) актуальні.';
    await loadData();
    draw();
  }

  /** 1. Внести / перевірити банківські реквізити (IBAN) */
  function openIbanModal(row) {
    const initialIban = normalizeIban(row.student_iban);
    const modal = openModal({
      title: `Банківські реквізити (IBAN) — ${row._fullName}`,
      primaryBtnText: 'ЗБЕРЕГТИ РЕКВІЗИТИ',
      bodyHtml: `
        <div class="${row._rnokppOk ? 'info-note' : 'warn-note'}">
          <b>РНОКПП:</b> ${escapeHtml(row._person?.rnokpp || (row._person?.rnokpp_refusal ? 'Відмова' : '—'))}
          ${row._rnokppOk ? ' <span class="badge-valid">[ВАЛІДНИЙ]</span>' : ' <span class="badge-invalid">⚠ РНОКПП не підтверджено</span>'}
        </div>
        <label class="field">IBAN отримувача (UA + 27 цифр = 29 символів) *
          <input name="student_iban" value="${escapeHtml(initialIban)}" placeholder="UA000000000000000000000000000" style="font-family:monospace;letter-spacing:0.5px;">
        </label>
        <div id="iban-counter" style="font-size:11px;margin:-6px 0 10px;color:#616161;">${initialIban.length} / 29</div>
        <label class="field">Найменування банку
          <input name="bank_name" value="${escapeHtml(row.bank_name || '')}" placeholder="АТ КБ «ПриватБанк» / АТ «Ощадбанк»">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const iban = normalizeIban(m.querySelector('[name="student_iban"]').value);
        const bankName = m.querySelector('[name="bank_name"]').value.trim();
        const errEl = m.querySelector('.error');

        if (!IBAN_REGEX.test(iban)) {
          errEl.textContent = 'IBAN має починатися з «UA» та містити рівно 27 цифр після префікса (усього 29 символів).';
          return false;
        }

        await updateRow('grants_finances', row.id, {
          student_iban: iban,
          bank_name: bankName || null
        });
        await logAudit('UPDATE_IBAN', row.id, `Оновлено IBAN (${iban}) та банк (${bankName || '—'}) для ${row._fullName}`);
        statusNotice = `Реквізити IBAN для ${row._fullName} збережено.`;
        await loadData();
        draw();
      }
    });

    const ibanInp = modal.querySelector('[name="student_iban"]');
    const counter = modal.querySelector('#iban-counter');
    ibanInp.addEventListener('input', () => {
      const clean = normalizeIban(ibanInp.value);
      ibanInp.value = clean;
      const valid = IBAN_REGEX.test(clean);
      counter.textContent = `${clean.length} / 29 ${valid ? '✓ Формат коректний' : ''}`;
      counter.style.color = valid ? '#00796b' : '#d32f2f';
    });
  }

  /** 2. Сформувати щомісячну відомість на виплату споживчої допомоги */
  function openStatementModal(selectedRows, visibleRows) {
    const sourceRows = selectedRows.length > 0 ? selectedRows : visibleRows;
    const included = sourceRows.filter(r => r._ready);
    const excluded = sourceRows.filter(r => !r._ready);

    if (included.length === 0) {
      alert('Серед обраних записів немає жодного отримувача, готового до виплати (перевірте РНОКПП, 29-значний IBAN та статус відвідуваності).');
      return;
    }

    const defaultNumber = `ВСД-${selectedMonth.split('-')[1] || '01'}/${selectedMonth.split('-')[0] || '2027'}`;
    const today = new Date().toISOString().slice(0, 10);

    const excludedHtml = excluded.length > 0
      ? `<div class="warn-note">
          <b>Буде виключено з відомості (${excluded.length}):</b><br>
          ${excluded.map(x => {
            const reasons = [];
            if (x._suspended) reasons.push(x._suspendReason || 'Виплату призупинено');
            if (!x._rnokppOk) reasons.push('РНОКПП не підтверджено');
            if (!x._ibanOk) reasons.push('Невірний/відсутній IBAN');
            return `• ${escapeHtml(x._fullName)}: ${escapeHtml(reasons.join(', '))}`;
          }).join('<br>')}
        </div>`
      : '';

    openModal({
      title: `Щомісячна відомість на виплату споживчої допомоги (${included.length} осіб)`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА СФОРМУВАТИ',
      wide: true,
      bodyHtml: `
        <div class="info-note">Готових до включення у відомість: <b>${included.length}</b> осіб.</div>
        ${excludedHtml}
        <div class="form-grid-3">
          <label class="field">Розрахунковий місяць *<input type="month" name="stmt_month" value="${escapeHtml(selectedMonth)}"></label>
          <label class="field">Номер виплатної відомості *<input name="stmt_number" value="${escapeHtml(defaultNumber)}"></label>
          <label class="field">Дата відомості *<input type="date" name="stmt_date" value="${today}"></label>
        </div>
        <p class="error"></p>
      `,
      onPrimaryClick(m) {
        const stmtMonth = m.querySelector('[name="stmt_month"]').value;
        const stmtNumber = m.querySelector('[name="stmt_number"]').value.trim();
        const stmtDate = m.querySelector('[name="stmt_date"]').value;
        if (!stmtMonth || !stmtNumber || !stmtDate) {
          m.querySelector('.error').textContent = 'Заповніть розрахунковий місяць, номер та дату відомості.';
          return false;
        }

        openKepModal(async signature => {
          let totalPayout = 0;
          for (const r of included) {
            const addAmt = Number(r._monthly || DEFAULT_AID_MONTHLY);
            const nextTotal = Number((r._paidTotal + addAmt).toFixed(2));
            totalPayout += addAmt;

            await updateRow('grants_finances', r.id, {
              consumer_aid_paid_total: nextTotal,
              last_aid_statement_month: stmtMonth,
              last_aid_statement_number: stmtNumber
            });
            await logAudit(
              'AID_STATEMENT_PAYOUT',
              r.id,
              `Відомість № ${stmtNumber} (${stmtMonth}): нараховано ${formatMoney(addAmt)} грн (всього: ${formatMoney(nextTotal)} грн). КЕП: ${signature.provider}`,
              true
            );
          }

          const rowsHtml = included.map((r, idx) => `
            <tr>
              <td style="text-align:center;">${idx + 1}</td>
              <td>${escapeHtml(r._fullName)}</td>
              <td style="text-align:center;">${escapeHtml(r._person?.rnokpp || 'відмова')}</td>
              <td style="text-align:center;">Кат. ${escapeHtml(r._category)}</td>
              <td style="text-align:center;">${escapeHtml(r._groupCode)}</td>
              <td>${escapeHtml(r.bank_name || '—')}</td>
              <td style="font-family:monospace;font-size:8.5pt;">${escapeHtml(r._ibanNorm)}</td>
              <td style="text-align:right;"><b>${escapeHtml(formatMoney(r._monthly))}</b></td>
              <td></td>
            </tr>`).join('');

          const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Відомість ${escapeHtml(stmtNumber)} — Споживча допомога</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: "Times New Roman", serif; font-size: 9.5pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 297mm; margin: 0 auto; padding: 12mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 10px; line-height: 1.3; }
    h2 { text-align: center; text-transform: uppercase; font-size: 12.5pt; margin: 8px 0 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 8.8pt; }
    th, td { border: 1px solid #000; padding: 4px 5px; }
    th { background: #f2f2f2; text-align: center; }
    tfoot td { font-weight: bold; background: #fafafa; }
    .signs { margin-top: 26px; display: flex; justify-content: space-between; font-size: 10pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Відомість № ${escapeHtml(stmtNumber)} на виплату щомісячної споживчої допомоги</h2>
    <div style="margin-bottom:8px;">
      <b>Розрахунковий місяць:</b> ${escapeHtml(stmtMonth)} &nbsp;|&nbsp;
      <b>Дата відомості:</b> ${escapeHtml(formatDateUA(stmtDate))} &nbsp;|&nbsp;
      <b>Кількість отримувачів:</b> ${included.length} &nbsp;|&nbsp;
      <b>Загальна сума:</b> ${escapeHtml(formatMoney(totalPayout))} грн
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:26px;">№</th>
          <th>ПІБ отримувача</th>
          <th>РНОКПП</th>
          <th>Кат. 1–4</th>
          <th>Група</th>
          <th>Банк</th>
          <th>IBAN (29 знаків)</th>
          <th>Сума до виплати (грн)</th>
          <th>Підпис / Примітка</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="7" style="text-align:right;">РАЗОМ ДО ВИПЛАТИ:</td>
          <td style="text-align:right;">${escapeHtml(formatMoney(totalPayout))}</td>
          <td></td>
        </tr>
      </tfoot>
    </table>
    <div class="signs">
      <div>Начальник ПФВ ______________ / ________________ /</div>
      <div>Головний бухгалтер ______________ / ________________ /</div>
      <div>Старший куратор ПВ ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

          openDocExportWindow(`Відомість ${stmtNumber}`, html, `Відомість_споживчої_допомоги_${stmtNumber}`);
          statusNotice = `Сформовано відомість № ${stmtNumber} на ${included.length} осіб (${formatMoney(totalPayout)} грн).`;
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  /** 3. Ручне коригування суми виплати */
  function openAdjustAidModal(row) {
    openModal({
      title: `Ручне коригування споживчої допомоги — ${row._fullName}`,
      primaryBtnText: 'ЗБЕРЕГТИ',
      bodyHtml: `
        <div class="form-grid">
          <label class="field">Щомісячна ставка (грн) *
            <input type="number" step="0.01" min="0" name="consumer_aid_monthly" value="${escapeHtml(row._monthly)}">
          </label>
          <label class="field">Нараховано всього (грн) *
            <input type="number" step="0.01" min="0" name="consumer_aid_paid_total" value="${escapeHtml(row._paidTotal)}">
          </label>
        </div>
        <label class="field">Підстава коригування (розпорядження / довідка ПФВ) *
          <input name="adjust_reason" placeholder="Наприклад: Довідка ПФВ № 21/27">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const nextMonthly = Number(m.querySelector('[name="consumer_aid_monthly"]').value) || 0;
        const nextTotal = Number(m.querySelector('[name="consumer_aid_paid_total"]').value) || 0;
        const reason = m.querySelector('[name="adjust_reason"]').value.trim();
        if (!reason) {
          m.querySelector('.error').textContent = 'Обов’язково вкажіть підставу коригування.';
          return false;
        }
        await updateRow('grants_finances', row.id, {
          consumer_aid_monthly: nextMonthly,
          consumer_aid_paid_total: nextTotal,
          pfv_notes: `Коригування СД (${reason}): ставка ${formatMoney(row._monthly)}→${formatMoney(nextMonthly)}, всього ${formatMoney(row._paidTotal)}→${formatMoney(nextTotal)}`
        });
        await logAudit('MANUAL_ADJUST_AID', row.id, `Коригування СД: ставка ${row._monthly}→${nextMonthly}, всього ${row._paidTotal}→${nextTotal}. Підстава: ${reason}`);
        statusNotice = `Суму споживчої допомоги для ${row._fullName} оновлено.`;
        await loadData();
        draw();
      }
    });
  }

  /** 4. Призупинити / Поновити виплату */
  function openToggleAidStatusModal(row) {
    const isCurrentlyManualSuspended = String(row.consumer_aid_status || 'Активна') === 'Виплату призупинено';
    const nextStatus = isCurrentlyManualSuspended ? 'Активна' : 'Виплату призупинено';
    const placeholder = nextStatus === 'Виплату призупинено'
      ? 'Неприступлення до занять / систематичні пропуски за поданням куратора'
      : 'Поновлено за довідкою куратора про явку';

    openModal({
      title: `${nextStatus === 'Активна' ? 'Поновити' : 'Призупинити'} виплату — ${row._fullName}`,
      primaryBtnText: nextStatus === 'Активна' ? 'ПОНОВИТИ ВИПЛАТУ' : 'ПРИЗУПИНИТИ ВИПЛАТУ',
      bodyHtml: `
        <div class="info-note">Поточний статус: <b>${escapeHtml(row.consumer_aid_status || 'Активна')}</b> → Новий: <b>${escapeHtml(nextStatus)}</b></div>
        <label class="field">Причина *
          <input name="status_reason" placeholder="${escapeHtml(placeholder)}">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const reason = m.querySelector('[name="status_reason"]').value.trim();
        if (!reason) {
          m.querySelector('.error').textContent = 'Вкажіть причину зміни статусу виплати.';
          return false;
        }
        await updateRow('grants_finances', row.id, {
          consumer_aid_status: nextStatus,
          pfv_notes: `${nextStatus}: ${reason}`
        });
        await logAudit('TOGGLE_AID_STATUS', row.id, `Статус СД змінено на «${nextStatus}». Причина: ${reason}`);
        statusNotice = `Статус виплати для ${row._fullName}: ${nextStatus}.`;
        await loadData();
        draw();
      }
    });
  }

  function matchStep(row, stepIndex) {
    if (stepIndex === 0) return true;
    if (stepIndex === 1) return row._ready;
    if (stepIndex === 2) return row._needsRequisites;
    if (stepIndex === 3) return row._suspended;
    return true;
  }

  function draw() {
    const allRows = buildEnrichedRows();
    const q = searchQuery.trim().toLowerCase();

    const filtered = allRows.filter(r => {
      if (!q) return true;
      const hay = `${r.id} ${r._fullName} ${r._person?.rnokpp || ''} ${r._groupCode} ${r._ibanNorm}`.toLowerCase();
      return hay.includes(q);
    });

    const steps = AID_STEPS.map((label, i) => ({
      label,
      count: filtered.filter(r => matchStep(r, i)).length
    }));

    const visibleRows = filtered.filter(r => matchStep(r, activeStep));

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => {
      activeStep = i;
      draw();
    });

    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.innerHTML = `
      <div class="sg-filters">
        <input type="text" id="aid-search" placeholder="Пошук за ПІБ, РНОКПП, групою або IBAN..." value="${escapeHtml(searchQuery)}">
        <label>Розрахунковий місяць:
          <input type="month" id="aid-month" value="${escapeHtml(selectedMonth)}" style="padding:3px 6px;border:1px solid #bdbdbd;background:#fff;">
        </label>
        <button type="button" class="btn small" id="btn-aid-sync">СИНХРОНІЗУВАТИ ОТРИМУВАЧІВ ПФВ</button>
        ${statusNotice ? `<span class="badge-valid" style="font-size:11px;">${escapeHtml(statusNotice)}</span>` : ''}
      </div>
    `;

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: '_ready', label: 'Допуск', render: r => statusBadge(r._ready) },
        { key: '_fullName', label: 'ПІБ слухача', render: r => r._student?.person_id
          ? `<button type="button" class="person-link" data-person-id="${escapeHtml(r._student.person_id)}">${escapeHtml(r._fullName)}</button>`
          : escapeHtml(r._fullName) },
        { key: '_groupCode', label: 'Група' },
        { key: '_category', label: 'Кат.', render: r => escapeHtml(`Кат. ${r._category}`) },
        { key: 'rnokpp', label: 'РНОКПП / Статус', render: r => {
          const val = r._person?.rnokpp_refusal ? 'Відмова' : escapeHtml(r._person?.rnokpp || '—');
          return r._rnokppOk
            ? `${val} <span class="badge-valid">[✓]</span>`
            : `${val} <span class="badge-invalid">⚠ РНОКПП не підтверджено</span>`;
        }},
        { key: 'student_iban', label: 'Банківський рахунок (IBAN)', render: r => {
          if (!r._ibanNorm) return '<span class="badge-invalid">— не внесено</span>';
          if (!r._ibanOk) return `<span class="badge-invalid" style="font-family:monospace;">⚠ ${escapeHtml(r._ibanNorm)}</span>`;
          return `<span style="font-family:monospace;">${escapeHtml(r._ibanNorm)}</span>`;
        }},
        { key: '_monthly', label: 'Місячна ставка (грн)', render: r => escapeHtml(formatMoney(r._monthly)) },
        { key: '_paidTotal', label: 'Нараховано всього (грн)', render: r => `<b>${escapeHtml(formatMoney(r._paidTotal))}</b>` },
        { key: 'consumer_aid_status', label: 'Статус виплати', render: r => {
          if (r._suspended) {
            return `<span class="badge-invalid">${r._autoSuspended ? 'Виплату призупинено (автоконтроль)' : 'Виплату призупинено'}</span>${r._suspendReason ? ` <span style="font-size:10px;color:#616161;">(${escapeHtml(r._suspendReason)})</span>` : ''}`;
          }
          return '<span class="badge-valid">Активна</span>';
        }}
      ],
      rows: visibleRows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Внести / перевірити банківські реквізити (IBAN)', min: 1, max: 1, onClick: ([r]) => openIbanModal(r) },
        { label: 'Сформувати щомісячну відомість на виплату споживчої допомоги', min: 0, onClick: sel => openStatementModal(sel, visibleRows) },
        { label: 'Ручне коригування суми виплати', min: 1, max: 1, onClick: ([r]) => openAdjustAidModal(r) },
        { label: 'Призупинити / Поновити виплату', min: 1, max: 1, onClick: ([r]) => openToggleAidStatusModal(r) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, toolbar, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });

    const searchInp = toolbar.querySelector('#aid-search');
    searchInp.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = searchInp.selectionStart;
      draw();
      const next = workspace.querySelector('#aid-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });

    toolbar.querySelector('#aid-month').addEventListener('change', e => {
      if (!e.target.value) return;
      selectedMonth = e.target.value;
      draw();
    });

    toolbar.querySelector('#btn-aid-sync').addEventListener('click', () => {
      syncRecipients();
    });
  }

  await loadData();
  draw();
}

const DORM_STEPS = [
  'Усі претенденти (Кат. 1–4 + гуртожиток)',
  'Активна компенсація (ордер і поселення ✓)',
  'Очікують реквізити поселення / ордера',
  'Припинено / Виселено / Відраховано'
];

const MAX_DORM_COMPENSATION = 800.0;

/**
 * Підмодуль 3. «Компенсація проживання в гуртожитку (до 800 грн/міс.)» (#dorm-compensation)
 * Постанова КМУ № 1628: гейткіпінг (денна, Кат. 1–4, needs_dormitory), контроль стелі 800 грн/міс.,
 * пропорційний перерахунок при поселенні/виселенні, зведена відомість А4 та експорт CSV.
 */
export async function renderDormCompensationModule(workspace) {
  const pageTitle = 'Компенсація проживання в гуртожитку (до 800 грн/міс.)';

  const now = new Date();
  let selectedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let activeStep = 0;
  let hideInactive = true;
  let searchQuery = '';
  let statusNotice = '';

  let grants = [];
  let students = [];
  let persons = [];
  let apps = [];
  let privs = [];

  async function loadData() {
    const [grData, sRes, pRes, aRes, prRes] = await Promise.all([
      safeFetchTable('grants_finances', 'id', false),
      supabase.from('students_pv').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('applications').select('*'),
      supabase.from('privileged_categories').select('*')
    ]);
    grants = grData;
    students = sRes.data || [];
    persons = pRes.data || [];
    apps = aRes.data || [];
    privs = prRes.data || [];
  }

  function hasConfirmedCategory1to4(personId, categoryCode) {
    const code = Number(categoryCode);
    if (code < 1 || code > 4) return false;
    return privs.some(pr =>
      Number(pr.person_id) === Number(personId) &&
      Number(pr.category_code) === code &&
      pr.is_confirmed === true
    );
  }

  async function logDormAudit(actionType, recordId, newValue, kepUsed = false) {
    try {
      await insertRow('audit_logs', {
        module_name: 'dorm_compensation',
        record_id: String(recordId),
        action_type: actionType,
        new_value: newValue,
        user_full_name: DEFAULT_USER_NAME,
        kep_signature_used: kepUsed
      });
    } catch {
      // Журнал аудиту не блокує основну операцію
    }
  }

  function calcDaysLivedInMonth(ym, checkinDate, endDate) {
    if (!checkinDate) return 0;
    const [yStr, mStr] = String(ym || '').split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    if (!year || !month) return 0;

    const monthStart = new Date(year, month - 1, 1);
    const daysInMonth = new Date(year, month, 0).getDate();
    const monthEnd = new Date(year, month - 1, daysInMonth);

    const checkin = new Date(checkinDate);
    if (Number.isNaN(checkin.getTime())) return 0;
    checkin.setHours(0, 0, 0, 0);

    const effectiveStart = checkin > monthStart ? checkin : monthStart;

    let effectiveEnd = monthEnd;
    if (endDate) {
      const checkout = new Date(endDate);
      if (!Number.isNaN(checkout.getTime())) {
        checkout.setHours(0, 0, 0, 0);
        if (checkout < effectiveEnd) effectiveEnd = checkout;
      }
    }

    if (effectiveEnd < effectiveStart) return 0;
    const rawDays = Math.floor((effectiveEnd - effectiveStart) / 86400000) + 1;
    return Math.min(30, Math.max(0, rawDays));
  }

  function calcMonthAmount(approvedMonthly, daysLived) {
    const rate = Math.min(MAX_DORM_COMPENSATION, Number(approvedMonthly) || 0);
    return Math.round(((rate / 30) * daysLived) * 100) / 100;
  }

  function buildEnrichedRows() {
    const sMap = new Map(students.map(s => [Number(s.id), s]));
    const pMap = new Map(persons.map(p => [Number(p.id), p]));
    const aMap = new Map(apps.map(a => [Number(a.id), a]));

    return grants
      .filter(g => {
        const s = sMap.get(Number(g.student_id));
        const app = s ? aMap.get(Number(s.application_id)) : null;
        const hasDormData = Boolean(g.dorm_number || g.dorm_order_number || g.dorm_checkin_date);
        const isEligibleApp = s && s.study_form === 'Денна' && Number(s.category_code) >= 1 && Number(s.category_code) <= 4 && app?.needs_dormitory === true;
        return hasDormData || isEligibleApp;
      })
      .map(g => {
        const student = sMap.get(Number(g.student_id)) || null;
        const person = student ? (pMap.get(Number(student.person_id)) || null) : null;
        const app = student ? (aMap.get(Number(student.application_id)) || null) : null;

        const dormNumber = g.dorm_number || student?.dormitory_number || '';
        const dormRoom = g.dorm_room || student?.dormitory_room || '';
        const orderNo = g.dorm_order_number || '';
        const orderDate = g.dorm_order_date || '';
        const contractNo = g.dorm_contract_number || '';
        const checkinDate = g.dorm_checkin_date || student?.dormitory_checkin_date || '';
        const checkoutDate = g.dorm_checkout_date || student?.dormitory_checkout_date || '';

        const hasRequisites = Boolean(dormNumber && dormRoom && (orderNo || contractNo) && checkinDate);
        const isExpelledOrCanceled = student && (student.status === 'Відраховано' || student.status === 'Скасовано');
        const effectiveEndDate = checkoutDate || (isExpelledOrCanceled ? (student.expulsion_date || student.status_date || '') : '');
        const isTerminated = Boolean(isExpelledOrCanceled || checkoutDate || String(g.dorm_compensation_status || '').startsWith('Припинено'));

        const tariff = Number(g.dorm_monthly_tariff ?? MAX_DORM_COMPENSATION);
        const approved = Math.min(MAX_DORM_COMPENSATION, Number(g.dorm_compensation_approved ?? tariff) || 0);
        const daysLived = hasRequisites ? calcDaysLivedInMonth(selectedMonth, checkinDate, effectiveEndDate) : 0;
        const monthSum = hasRequisites ? calcMonthAmount(approved, daysLived) : 0;
        const totalPaid = Number(g.dorm_total_paid || 0);

        let statusText = 'Очікує реквізити поселення';
        if (isTerminated) {
          statusText = effectiveEndDate
            ? `Припинено (вибуття ${formatDateUA(effectiveEndDate)})`
            : 'Припинено (виселення)';
        } else if (hasRequisites) {
          statusText = 'Активна';
        }

        const isReady = hasRequisites && !isTerminated;
        const isWaiting = !hasRequisites && !isTerminated;

        return {
          ...g,
          _student: student,
          _person: person,
          _app: app,
          _fullName: personName(person),
          _category: student?.category_code || '—',
          _dormNumber: dormNumber,
          _dormRoom: dormRoom,
          _orderNo: orderNo,
          _orderDate: orderDate,
          _contractNo: contractNo,
          _checkinDate: checkinDate,
          _checkoutDate: checkoutDate,
          _effectiveEndDate: effectiveEndDate,
          _hasRequisites: hasRequisites,
          _isTerminated: isTerminated,
          _isReady: isReady,
          _isWaiting: isWaiting,
          _tariff: tariff,
          _approved: approved,
          _daysLived: daysLived,
          _monthSum: monthSum,
          _totalPaid: totalPaid,
          _statusText: statusText,
          active: !isTerminated
        };
      });
  }

  /** Синхронізація слухачів гуртожитку (денна, Кат. 1–4, needs_dormitory = true) */
  async function syncDormStudents() {
    const byStudentId = new Map(grants.map(g => [Number(g.student_id), g]));
    const aMap = new Map(apps.map(a => [Number(a.id), a]));
    let created = 0;

    for (const s of students) {
      if (s.study_form !== 'Денна') continue;
      const cat = Number(s.category_code);
      if (!hasConfirmedCategory1to4(s.person_id, cat)) continue;
      const app = aMap.get(Number(s.application_id));
      if (!app || app.needs_dormitory !== true) continue;

      if (!byStudentId.has(Number(s.id))) {
        const inserted = await insertRow('grants_finances', {
          student_id: s.id,
          grant_monthly_rate: 3000,
          grant_total_amount: 3000 * Number(s.duration_months || 6),
          diia_status: 'Очікує сертифікат Дії',
          dorm_compensation_status: 'Очікує реквізити поселення',
          dorm_monthly_tariff: MAX_DORM_COMPENSATION,
          dorm_compensation_approved: MAX_DORM_COMPENSATION,
          dorm_total_paid: 0
        });
        await logDormAudit('SYNC_DORM_CREATE', inserted.id, `Створено запис компенсації гуртожитку для слухача ID ${s.id}`);
        created++;
      }
    }

    statusNotice = created > 0
      ? `Синхронізацію завершено: додано ${created} нових претендентів.`
      : 'Синхронізацію завершено: усі претенденти (Кат. 1–4 + гуртожиток) уже в реєстрі.';
    await loadData();
    draw();
  }

  /** 1. Внести / редагувати реквізити поселення та ордера */
  function openSettlementModal(row) {
    const initialTariff = Number(row._tariff || MAX_DORM_COMPENSATION);
    const initialApproved = Math.min(MAX_DORM_COMPENSATION, initialTariff);

    const modal = openModal({
      title: `Реквізити поселення та ордера — ${row._fullName}`,
      primaryBtnText: 'ЗБЕРЕГТИ',
      wide: true,
      bodyHtml: `
        <div class="form-grid">
          <label class="field">Номер гуртожитку *
            <input name="dorm_number" value="${escapeHtml(row._dormNumber)}" placeholder="Гуртожиток № 4">
          </label>
          <label class="field">Номер кімнати *
            <input name="dorm_room" value="${escapeHtml(row._dormRoom)}" placeholder="312">
          </label>
          <label class="field">Номер ордера на поселення *
            <input name="dorm_order_number" value="${escapeHtml(row._orderNo)}" placeholder="ОРД-2027/041">
          </label>
          <label class="field">Дата ордера *
            <input type="date" name="dorm_order_date" value="${escapeHtml(row._orderDate)}">
          </label>
          <label class="field">Номер договору найму жилого приміщення
            <input name="dorm_contract_number" value="${escapeHtml(row._contractNo)}" placeholder="ДН-4/312">
          </label>
          <label class="field">Дата поселення (початку нарахування) *
            <input type="date" name="dorm_checkin_date" value="${escapeHtml(row._checkinDate)}">
          </label>
          <label class="field">Фактичний місячний тариф гуртожитку (грн) *
            <input type="number" step="0.01" min="0" name="dorm_monthly_tariff" value="${escapeHtml(initialTariff.toFixed(2))}">
          </label>
          <label class="field">Затверджена компенсація (грн/міс., макс. 800,00) *
            <input type="number" step="0.01" min="0" max="800" name="dorm_compensation_approved" value="${escapeHtml(initialApproved.toFixed(2))}">
          </label>
        </div>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const dorm_number = val('dorm_number');
        const dorm_room = val('dorm_room');
        const dorm_order_number = val('dorm_order_number');
        const dorm_order_date = val('dorm_order_date');
        const dorm_contract_number = val('dorm_contract_number') || null;
        const dorm_checkin_date = val('dorm_checkin_date');
        const dorm_monthly_tariff = Number(val('dorm_monthly_tariff')) || 0;
        const dorm_compensation_approved = Number(val('dorm_compensation_approved')) || 0;
        const errEl = m.querySelector('.error');

        if (!dorm_number || !dorm_room || !dorm_order_number || !dorm_order_date || !dorm_checkin_date) {
          errEl.textContent = 'Заповніть усі обов’язкові поля (позначені *).';
          return false;
        }
        if (dorm_compensation_approved > MAX_DORM_COMPENSATION) {
          errEl.textContent = 'Блокування: розмір компенсації не може перевищувати 800,00 грн/міс. (Постанова КМУ № 1628).';
          return false;
        }

        await updateRow('grants_finances', row.id, {
          dorm_number,
          dorm_room,
          dorm_order_number,
          dorm_order_date,
          dorm_contract_number,
          dorm_checkin_date,
          dorm_monthly_tariff,
          dorm_compensation_approved,
          dorm_compensation_status: 'Активна'
        });

        if (row._student?.id) {
          await updateRow('students_pv', row._student.id, {
            dormitory_number: dorm_number,
            dormitory_room: dorm_room,
            dormitory_checkin_date: dorm_checkin_date
          });
        }

        await logDormAudit(
          'DORM_SETTLEMENT_UPDATE',
          row.id,
          `Поселення: ${dorm_number}, кімн. ${dorm_room}, ордер № ${dorm_order_number} від ${dorm_order_date}, тариф ${formatMoney(dorm_monthly_tariff)}, комп. ${formatMoney(dorm_compensation_approved)} грн/міс.`
        );
        statusNotice = `Реквізити поселення для ${row._fullName} збережено.`;
        await loadData();
        draw();
      }
    });

    const tariffInp = modal.querySelector('[name="dorm_monthly_tariff"]');
    const approvedInp = modal.querySelector('[name="dorm_compensation_approved"]');
    tariffInp.addEventListener('input', () => {
      const t = Number(tariffInp.value) || 0;
      approvedInp.value = Math.min(MAX_DORM_COMPENSATION, t).toFixed(2);
    });
  }

  /** 2. Зафіксувати виселення та провести пропорційний перерахунок */
  function openCheckoutModal(row) {
    const today = new Date().toISOString().slice(0, 10);
    const modal = openModal({
      title: `Виселення та пропорційний перерахунок — ${row._fullName}`,
      primaryBtnText: 'ЗАФІКСУВАТИ ВИСЕЛЕННЯ',
      bodyHtml: `
        <div class="info-note">Місячна компенсація: <b>${formatMoney(row._approved)} грн/міс.</b></div>
        <label class="field">Дата виселення з гуртожитку *
          <input type="date" name="dorm_checkout_date" value="${escapeHtml(row._checkoutDate || today)}">
        </label>
        <label class="field">Підстава виселення *
          <select name="checkout_reason">
            <option value="за власним бажанням">за власним бажанням</option>
            <option value="відрахування зі ЗВО">відрахування зі ЗВО</option>
            <option value="порушення правил проживання">порушення правил проживання</option>
            <option value="завершення навчання">завершення навчання</option>
          </select>
        </label>
        <div id="checkout-preview" class="warn-note"></div>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const checkoutDate = m.querySelector('[name="dorm_checkout_date"]').value;
        const reason = m.querySelector('[name="checkout_reason"]').value;
        if (!checkoutDate) {
          m.querySelector('.error').textContent = 'Вкажіть дату виселення з гуртожитку.';
          return false;
        }
        const ym = checkoutDate.slice(0, 7);
        const days = calcDaysLivedInMonth(ym, row._checkinDate || `${ym}-01`, checkoutDate);
        const sum = calcMonthAmount(row._approved, days);

        await updateRow('grants_finances', row.id, {
          dorm_checkout_date: checkoutDate,
          dorm_compensation_status: 'Припинено (виселення)',
          pfv_notes: `Виселення ${formatDateUA(checkoutDate)} (${reason}). Днів у міс.: ${days}, пропорц. сума: ${formatMoney(sum)} грн`
        });

        if (row._student?.id) {
          await updateRow('students_pv', row._student.id, {
            dormitory_checkout_date: checkoutDate
          });
        }

        await logDormAudit(
          'DORM_CHECKOUT',
          row.id,
          `Виселення ${checkoutDate} (${reason}). Перерахунок: ${days} дн., сума ${formatMoney(sum)} грн`
        );
        statusNotice = `Виселення для ${row._fullName} зафіксовано (${days} дн., ${formatMoney(sum)} грн).`;
        await loadData();
        draw();
      }
    });

    const dateInp = modal.querySelector('[name="dorm_checkout_date"]');
    const previewEl = modal.querySelector('#checkout-preview');
    const refreshPreview = () => {
      const dt = dateInp.value;
      if (!dt) { previewEl.textContent = ''; return; }
      const ym = dt.slice(0, 7);
      const days = calcDaysLivedInMonth(ym, row._checkinDate || `${ym}-01`, dt);
      const sum = calcMonthAmount(row._approved, days);
      previewEl.innerHTML = `У місяці <b>${escapeHtml(ym)}</b> фактично днів проживання: <b>${days}</b>. Пропорційна сума компенсації: <b>${escapeHtml(formatMoney(sum))} грн</b>.`;
    };
    dateInp.addEventListener('change', refreshPreview);
    refreshPreview();
  }

  /** 3. Зведена відомість компенсації витрат на гуртожиток за місяць (А4 landscape) */
  function openDormStatementModal(selectedRows, visibleRows) {
    const sourceRows = selectedRows.length > 0 ? selectedRows : visibleRows;
    const included = sourceRows.filter(r => r._isReady && r._daysLived > 0);
    if (included.length === 0) {
      alert('Немає активних отримувачів компенсації з реквізитами поселення за обраний місяць.');
      return;
    }

    const defaultNumber = `ВКГ-${selectedMonth.split('-')[1] || '01'}/${selectedMonth.split('-')[0] || '2027'}`;
    openModal({
      title: `Зведена відомість компенсації гуртожитку (${included.length} осіб)`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА СФОРМУВАТИ',
      bodyHtml: `
        <div class="info-note">Буде включено <b>${included.length}</b> активних отримувачів компенсації.</div>
        <div class="form-grid">
          <label class="field">Розрахунковий місяць *
            <input type="month" name="stmt_month" value="${escapeHtml(selectedMonth)}">
          </label>
          <label class="field">Номер відомості *
            <input name="stmt_number" value="${escapeHtml(defaultNumber)}">
          </label>
        </div>
        <p class="error"></p>
      `,
      onPrimaryClick(m) {
        const stmtMonth = m.querySelector('[name="stmt_month"]').value;
        const stmtNumber = m.querySelector('[name="stmt_number"]').value.trim();
        if (!stmtMonth || !stmtNumber) {
          m.querySelector('.error').textContent = 'Вкажіть розрахунковий місяць та номер відомості.';
          return false;
        }

        openKepModal(async signature => {
          let totalSum = 0;
          for (const r of included) {
            const days = calcDaysLivedInMonth(stmtMonth, r._checkinDate, r._effectiveEndDate);
            const sum = calcMonthAmount(r._approved, days);
            const nextTotal = Number((r._totalPaid + sum).toFixed(2));
            totalSum += sum;

            await updateRow('grants_finances', r.id, {
              dorm_total_paid: nextTotal,
              pfv_notes: `Відомість гуртожитку № ${stmtNumber} (${stmtMonth}): ${formatMoney(sum)} грн (${days} дн.)`
            });
            await logDormAudit(
              'DORM_STATEMENT_PAYOUT',
              r.id,
              `Відомість № ${stmtNumber} (${stmtMonth}): ${formatMoney(sum)} грн (${days} дн.). КЕП: ${signature.provider}`,
              true
            );
          }

          const rowsHtml = included.map((r, idx) => {
            const days = calcDaysLivedInMonth(stmtMonth, r._checkinDate, r._effectiveEndDate);
            const sum = calcMonthAmount(r._approved, days);
            return `
              <tr>
                <td style="text-align:center;">${idx + 1}</td>
                <td>${escapeHtml(r._fullName)}</td>
                <td style="text-align:center;">${escapeHtml(r._person?.rnokpp || 'відмова')}</td>
                <td style="text-align:center;">Кат. ${escapeHtml(r._category)}</td>
                <td>${escapeHtml(`${r._dormNumber}, кімн. ${r._dormRoom}`)}</td>
                <td>${escapeHtml([r._orderNo ? `Орд. № ${r._orderNo}` : '', r._contractNo ? `Дог. ${r._contractNo}` : ''].filter(Boolean).join(' / '))}</td>
                <td style="text-align:right;">${escapeHtml(formatMoney(r._tariff))}</td>
                <td style="text-align:center;">${days}</td>
                <td style="text-align:right;"><b>${escapeHtml(formatMoney(sum))}</b></td>
              </tr>`;
          }).join('');

          const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Відомість компенсації гуртожитку ${escapeHtml(stmtNumber)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: "Times New Roman", serif; font-size: 9.5pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 297mm; margin: 0 auto; padding: 12mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 10px; }
    h2 { text-align: center; text-transform: uppercase; font-size: 12pt; margin: 8px 0 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 8.8pt; }
    th, td { border: 1px solid #000; padding: 4px 5px; }
    th { background: #f2f2f2; text-align: center; }
    tfoot td { font-weight: bold; background: #fafafa; }
    .signs { margin-top: 26px; display: flex; justify-content: space-between; font-size: 9.8pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Зведена відомість № ${escapeHtml(stmtNumber)} нарахування компенсації витрат на проживання у студентському гуртожитку ДТЕУ</h2>
    <div style="margin-bottom:8px;">
      <b>Розрахунковий місяць:</b> ${escapeHtml(stmtMonth)} &nbsp;|&nbsp;
      <b>Отримувачів:</b> ${included.length} &nbsp;|&nbsp;
      <b>Загальна сума:</b> ${escapeHtml(formatMoney(totalSum))} грн
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:24px;">№</th>
          <th>ПІБ слухача</th>
          <th>РНОКПП</th>
          <th>Кат. 1–4</th>
          <th>Гуртожиток / кімната</th>
          <th>№ ордера / договору</th>
          <th>Фактичний тариф (грн)</th>
          <th>Днів прожив.</th>
          <th>Компенсація за міс. (грн, до 800,00)</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="8" style="text-align:right;">РАЗОМ ДО НАРАХУВАННЯ:</td>
          <td style="text-align:right;">${escapeHtml(formatMoney(totalSum))}</td>
        </tr>
      </tfoot>
    </table>
    <div class="signs">
      <div>Директор студмістечка ______________ / ________________ /</div>
      <div>Начальник ПФВ ______________ / ________________ /</div>
      <div>Старший куратор ПВ ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

          openDocExportWindow(`Відомість гуртожитку ${stmtNumber}`, html, `Відомість_гуртожиток_${stmtNumber}`);
          statusNotice = `Сформовано відомість № ${stmtNumber} (${included.length} осіб, ${formatMoney(totalSum)} грн).`;
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  /** 4. Експорт реєстру компенсації у CSV / Excel (протокол ЄДЕБО п. 5.1.1.7) */
  function exportDormCsv(targetRows) {
    const safeCsv = val => `="${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = ['ID', 'ПІБ слухача', 'РНОКПП', 'Категорія', 'Гуртожиток', 'Кімната', 'Номер ордера', 'Дата ордера', 'Тариф (грн)', 'Компенсація (грн/міс)', 'Днів у місяці', 'Сума за місяць (грн)', 'Статус'];
    const csvLines = [headers.join(';')];
    for (const r of targetRows) {
      csvLines.push([
        r.id,
        `"${String(r._fullName || '').replace(/"/g, '""')}"`,
        safeCsv(r._person?.rnokpp || ''),
        r._category,
        `"${String(r._dormNumber || '').replace(/"/g, '""')}"`,
        safeCsv(r._dormRoom || ''),
        safeCsv(r._orderNo || ''),
        r._orderDate || '',
        r._tariff,
        r._approved,
        r._daysLived,
        r._monthSum,
        `"${String(r._statusText || '').replace(/"/g, '""')}"`
      ].join(';'));
    }

    const blob = new Blob(['\ufeff' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Реєстр_компенсації_гуртожитку_${selectedMonth}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    statusNotice = `Експортовано реєстр (${targetRows.length} записів) у CSV зі збереженням провідних нулів.`;
    draw();
  }

  function matchStep(row, stepIndex) {
    if (stepIndex === 0) return true;
    if (stepIndex === 1) return row._isReady;
    if (stepIndex === 2) return row._isWaiting;
    if (stepIndex === 3) return row._isTerminated;
    return true;
  }

  function draw() {
    const allRows = buildEnrichedRows();
    const q = searchQuery.trim().toLowerCase();

    const filtered = allRows.filter(r => {
      if (!q) return true;
      const hay = `${r.id} ${r._fullName} ${r._person?.rnokpp || ''} ${r._dormNumber} ${r._dormRoom} ${r._orderNo}`.toLowerCase();
      return hay.includes(q);
    });

    const steps = DORM_STEPS.map((label, i) => ({
      label,
      count: filtered.filter(r => matchStep(r, i)).length
    }));

    const visibleRows = filtered.filter(r => matchStep(r, activeStep));

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => {
      activeStep = i;
      draw();
    });

    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.innerHTML = `
      <div class="sg-filters">
        <input type="text" id="dorm-search" placeholder="Пошук за ПІБ, РНОКПП, гуртожитком, кімнатою або ордером..." value="${escapeHtml(searchQuery)}">
        <label>Розрахунковий місяць:
          <input type="month" id="dorm-month" value="${escapeHtml(selectedMonth)}" style="padding:3px 6px;border:1px solid #bdbdbd;background:#fff;">
        </label>
        <button type="button" class="btn small" id="btn-dorm-sync">СИНХРОНІЗУВАТИ СЛУХАЧІВ ГУРТОЖИТКУ</button>
        ${statusNotice ? `<span class="badge-valid" style="font-size:11px;">${escapeHtml(statusNotice)}</span>` : ''}
      </div>
    `;

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: '_isReady', label: 'Допуск', render: r => statusBadge(r._isReady) },
        { key: '_fullName', label: 'ПІБ слухача', render: r => r._student?.person_id
          ? `<button type="button" class="person-link" data-person-id="${escapeHtml(r._student.person_id)}">${escapeHtml(r._fullName)}</button>`
          : escapeHtml(r._fullName) },
        { key: '_category', label: 'Кат.', render: r => escapeHtml(`Кат. ${r._category}`) },
        { key: '_dormNumber', label: 'Гуртожиток / Кімната', render: r =>
          r._dormNumber
            ? escapeHtml(`${r._dormNumber}${r._dormRoom ? `, кімн. ${r._dormRoom}` : ''}`)
            : '<span class="badge-invalid">— не поселено</span>' },
        { key: '_orderNo', label: 'Ордер / Договір найму', render: r => {
          const parts = [];
          if (r._orderNo) parts.push(`№ ${escapeHtml(r._orderNo)}${r._orderDate ? ` від ${escapeHtml(formatDateUA(r._orderDate))}` : ''}`);
          if (r._contractNo) parts.push(`Дог. ${escapeHtml(r._contractNo)}`);
          return parts.join(' / ') || '—';
        }},
        { key: '_checkinDate', label: 'Період проживання', render: r =>
          r._checkinDate
            ? `З ${escapeHtml(formatDateUA(r._checkinDate))} — ${r._effectiveEndDate ? `по ${escapeHtml(formatDateUA(r._effectiveEndDate))}` : 'по т.ч.'}`
            : '—' },
        { key: '_tariff', label: 'Тариф / Компенсація (грн/міс.)', render: r =>
          `Тариф: ${escapeHtml(formatMoney(r._tariff))} → Комп.: <b>${escapeHtml(formatMoney(r._approved))}</b>` },
        { key: '_monthSum', label: 'Днів у розрах. міс. / Сума (грн)', render: r =>
          r._hasRequisites
            ? `${r._daysLived} дн. / <b>${escapeHtml(formatMoney(r._monthSum))}</b>`
            : '0 дн. / 0,00' },
        { key: '_statusText', label: 'Статус компенсації', render: r => {
          if (r._isTerminated) return `<span class="badge-invalid">${escapeHtml(r._statusText)}</span>`;
          if (r._isReady) return `<span class="badge-valid">${escapeHtml(r._statusText)}</span>`;
          return `<span class="badge-pending">${escapeHtml(r._statusText)}</span>`;
        }}
      ],
      rows: visibleRows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Внести / редагувати реквізити поселення та ордера', min: 1, max: 1, onClick: ([r]) => openSettlementModal(r) },
        { label: 'Зафіксувати виселення та провести пропорційний перерахунок', min: 1, max: 1, onClick: ([r]) => openCheckoutModal(r) },
        { label: 'Сформувати зведену відомість компенсації витрат на гуртожиток за місяць (А4)', min: 0, onClick: sel => openDormStatementModal(sel, visibleRows) },
        { label: 'Експортувати реєстр компенсації у CSV / Excel (протокол ЄДЕБО п. 5.1.1.7)', min: 0, onClick: sel => exportDormCsv(sel.length ? sel : visibleRows) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, toolbar, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });

    const searchInp = toolbar.querySelector('#dorm-search');
    searchInp.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = searchInp.selectionStart;
      draw();
      const next = workspace.querySelector('#dorm-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });

    toolbar.querySelector('#dorm-month').addEventListener('change', e => {
      if (!e.target.value) return;
      selectedMonth = e.target.value;
      draw();
    });

    toolbar.querySelector('#btn-dorm-sync').addEventListener('click', () => {
      syncDormStudents();
    });
  }

  await loadData();
  draw();
}
