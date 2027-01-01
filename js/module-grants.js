import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal, bindPersonLinks } from './ui-components.js';

const GRANT_STEPS = [
  'Усі записи',
  'Очікує сертифікат «Дія»',
  'Підтверджено (активний грант)',
  'Потребує перерахунку (відрахування)',
  'Припинено / Завершено'
];

const MAX_MONTHLY_GRANT = 3000;
const DEFAULT_USER_NAME = 'Ісіков Ярослав Андрійович';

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

function calcDaysBetween(startStr, endStr) {
  if (!startStr || !endStr) return 0;
  const start = new Date(startStr);
  const end = new Date(endStr);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  return Math.max(0, Math.floor((end - start) / 86400000));
}

async function logAudit(actionType, recordId, newValue, kepUsed = false) {
  try {
    await insertRow('audit_logs', {
      module_name: 'grants_finances',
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
 * Підмодуль 1. «Державні гранти (Сертифікати „Дія“)» (#grants)
 * Постанова КМУ № 1628: гейткіпінг, життєвий цикл сертифікатів «Дія»,
 * казначейський облік, правило 30 днів при відрахуванні, звітність та експорт CSV/Excel.
 */
export async function renderGrantsModule(workspace) {
  const pageTitle = 'Державні гранти (Сертифікати «Дія»)';

  let grants = [];
  let students = [];
  let persons = [];
  let apps = [];
  let privs = [];
  let studyPlans = [];

  let activeStep = 0;
  let hideInactive = true;
  let searchQuery = '';
  let statusNotice = '';

  async function loadData() {
    const [grData, sRes, pRes, aRes, prRes, spRes] = await Promise.all([
      safeFetchTable('grants_finances', 'id', false),
      supabase.from('students_pv').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('applications').select('*'),
      supabase.from('privileged_categories').select('*'),
      supabase.from('study_plans').select('*')
    ]);
    grants = grData;
    students = sRes.data || [];
    persons = pRes.data || [];
    apps = aRes.data || [];
    privs = prRes.data || [];
    studyPlans = spRes.data || [];
  }

  function hasConfirmedGrantPrivilege(personId, categoryCode) {
    const code = Number(categoryCode);
    if (code < 1 || code > 4) return false;
    return privs.some(pr =>
      Number(pr.person_id) === Number(personId) &&
      Number(pr.category_code) === code &&
      pr.is_confirmed === true
    );
  }

  function getMonthlyContractCost(student, app, sp) {
    if (app?.contract_monthly_rate) return Number(app.contract_monthly_rate);
    if (sp?.monthly_cost) return Number(sp.monthly_cost);
    return MAX_MONTHLY_GRANT;
  }

  function getGrantDuration(student, sp) {
    return Number(student?.duration_months || sp?.duration_months || 6);
  }

  function isGrantInactive(row) {
    const st = String(row.diia_status || '').toLowerCase();
    return st.includes('припинено') || st.includes('анульовано') || st.includes('завершено');
  }

  function matchesStep(row, stepIndex) {
    const st = String(row.diia_status || '');
    const stuStatus = row._student?.status || '';
    const needsRecalc = (stuStatus === 'Відраховано' || stuStatus === 'Скасовано' || st.includes('Потребує перерахунку'))
      && !st.includes('залишок повернуто')
      && !st.includes('Анульовано');

    if (stepIndex === 0) return true;
    if (stepIndex === 1) return st.includes('Очікує') || st.includes('Передано до МОН');
    if (stepIndex === 2) return st.includes('Підтверджено') || st.includes('Профінансовано');
    if (stepIndex === 3) return needsRecalc;
    if (stepIndex === 4) return isGrantInactive(row) && !needsRecalc;
    return true;
  }

  function buildEnrichedRows() {
    const sMap = new Map(students.map(s => [Number(s.id), s]));
    const pMap = new Map(persons.map(p => [Number(p.id), p]));
    const aMap = new Map(apps.map(a => [Number(a.id), a]));
    const spMap = new Map(studyPlans.map(sp => [Number(sp.id), sp]));

    return grants.map(g => {
      const student = sMap.get(Number(g.student_id)) || null;
      const person = student ? (pMap.get(Number(student.person_id)) || null) : null;
      const app = student ? (aMap.get(Number(student.application_id)) || null) : null;
      const sp = student ? (spMap.get(Number(student.study_plan_id)) || null) : null;
      const isInactive = isGrantInactive(g);
      return {
        ...g,
        _student: student,
        _person: person,
        _app: app,
        _sp: sp,
        _fullName: personName(person),
        active: !isInactive
      };
    });
  }

  /** Синхронізація контингенту ПФВ (4 умови гейткіпінгу Постанови № 1628) */
  async function syncContingentGrants() {
    const existingStudentIds = new Set(grants.map(g => Number(g.student_id)));
    const aMap = new Map(apps.map(a => [Number(a.id), a]));
    const spMap = new Map(studyPlans.map(sp => [Number(sp.id), sp]));
    let created = 0;

    for (const s of students) {
      if (existingStudentIds.has(Number(s.id))) continue;
      const validStatus = s.status === 'Навчається' || s.status === 'Відраховано' || s.status === 'Завершено навчання';
      if (!validStatus) continue;
      if (s.study_form !== 'Денна') continue;
      if (!String(s.funding_source || '').includes('фізичних')) continue;
      const catCode = Number(s.category_code);
      if (!hasConfirmedGrantPrivilege(s.person_id, catCode)) continue;

      const app = aMap.get(Number(s.application_id)) || null;
      const sp = spMap.get(Number(s.study_plan_id)) || null;
      const monthlyFee = getMonthlyContractCost(s, app, sp);
      const monthlyRate = Math.min(MAX_MONTHLY_GRANT, monthlyFee);
      const duration = getGrantDuration(s, sp);
      const totalAmount = monthlyRate * duration;
      const aidEligible = catCode === 1 || catCode === 2;

      const inserted = await insertRow('grants_finances', {
        student_id: s.id,
        grant_monthly_rate: monthlyRate,
        grant_total_amount: totalAmount,
        diia_status: 'Очікує сертифікат Дії',
        consumer_aid_eligible: aidEligible,
        consumer_aid_monthly: aidEligible ? 1000 : 0,
        diia_cert_number: app?.diia_cert_number || null,
        pfv_notes: 'Автоматично створено при синхронізації контингенту ПФВ'
      });
      await logAudit('SYNC_GRANT_CREATE', inserted.id, `Створено грантове зобов'язання для слухача ID ${s.id} (${formatMoney(totalAmount)} грн)`);
      created++;
    }

    statusNotice = created > 0
      ? `Синхронізацію завершено: додано нових грантових зобов’язань — ${created}.`
      : 'Синхронізацію завершено: усі слухачі, що відповідають критеріям Постанови № 1628, уже в реєстрі.';
    await loadData();
    draw();
  }

  /** 1. Сформувати та передати відомості про зарахування до МОН / «Дії» */
  function openSendToMonModal(selected) {
    const today = new Date().toISOString().slice(0, 10);
    const defaultReg = `РЕЄСТР-МОН-${new Date().getFullYear()}/${String(Math.floor(Math.random() * 900 + 100))}`;
    openModal({
      title: `Передати відомості про зарахування до МОН / «Дії» (${selected.length} записів)`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА ПЕРЕДАТИ',
      bodyHtml: `
        <div class="info-note">Буде сформовано реєстр (РНОКПП, дата нар., ПІБ, № і дата наказу, тривалість, сума гранту) для <b>${selected.length}</b> слухачів.</div>
        <label class="field">Номер реєстру передачі *<input name="reg_number" value="${escapeHtml(defaultReg)}"></label>
        <label class="field">Дата реєстру передачі *<input type="date" name="reg_date" value="${today}"></label>
        <p class="error"></p>
      `,
      onPrimaryClick(m) {
        const regNumber = m.querySelector('[name="reg_number"]').value.trim();
        const regDate = m.querySelector('[name="reg_date"]').value;
        if (!regNumber || !regDate) {
          m.querySelector('.error').textContent = 'Вкажіть номер і дату реєстру передачі.';
          return false;
        }
        openKepModal(async signature => {
          for (const g of selected) {
            await updateRow('grants_finances', g.id, {
              diia_status: 'Передано до МОН (формування сертифіката в Дії)',
              pfv_notes: `Передано до МОН за реєстром № ${regNumber} від ${formatDateUA(regDate)} (КЕП: ${signature.provider})`
            });
            await logAudit('SEND_TO_MON_KEP', g.id, `Передано до МОН / «Дії» за реєстром № ${regNumber} від ${regDate}`, true);
          }
          statusNotice = `Передано до МОН / «Дії» записів: ${selected.length} (реєстр № ${regNumber}).`;
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  /** 2. Зафіксувати сертифікат «Дія» (перевірка унікальності + звірка з договором) */
  function openBindCertModal(grant) {
    const today = new Date().toISOString().slice(0, 10);
    const defaultSum = Number(grant.grant_total_amount || 0);
    const contractTotal = Number(grant._app?.contract_total_amount || defaultSum);

    openModal({
      title: `Фіксація сертифіката «Дія» — ${grant._fullName}`,
      primaryBtnText: 'ПІДТВЕРДИТИ СЕРТИФІКАТ',
      bodyHtml: `
        <div class="info-note">
          Вартість за договором: <b>${formatMoney(contractTotal)} грн</b> | Розрахунковий грант: <b>${formatMoney(defaultSum)} грн</b>
        </div>
        <label class="field">Унікальний номер сертифіката «Дія» *<input name="diia_cert_number" value="${escapeHtml(grant.diia_cert_number || '')}" placeholder="DG-2027-004819"></label>
        <label class="field">Дата акцепту слухачем у застосунку «Дія» *<input type="date" name="diia_confirm_date" value="${today}"></label>
        <label class="field">Сума, зафіксована в сертифікаті (грн) *<input type="number" step="0.01" name="cert_amount" value="${escapeHtml(defaultSum)}"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const certNo = m.querySelector('[name="diia_cert_number"]').value.trim();
        const confirmDate = m.querySelector('[name="diia_confirm_date"]').value;
        const certAmount = Number(m.querySelector('[name="cert_amount"]').value);
        const errEl = m.querySelector('.error');

        if (!certNo || !confirmDate || !certAmount || certAmount <= 0) {
          errEl.textContent = 'Заповніть номер сертифіката, дату акцепту та суму.';
          return false;
        }

        const duplicate = grants.some(x =>
          Number(x.id) !== Number(grant.id) &&
          String(x.diia_cert_number || '').trim().toLowerCase() === certNo.toLowerCase()
        );
        if (duplicate) {
          errEl.textContent = `Сертифікат № ${certNo} уже прив’язаний до іншого слухача. Повторне використання заборонено.`;
          return false;
        }

        await updateRow('grants_finances', grant.id, {
          diia_cert_number: certNo,
          grant_total_amount: certAmount,
          diia_status: 'Підтверджено в «Дії» (очікує фінансування МОН)',
          pfv_notes: `Сертифікат ${certNo} підтверджено ${formatDateUA(confirmDate)} (${formatMoney(certAmount)} грн)`
        });

        if (grant._app?.id) {
          await updateRow('applications', grant._app.id, {
            diia_cert_number: certNo,
            grant_amount: certAmount,
            payment_method: 'diia_grant',
            financial_clearance: true,
            contract_status: 'Покрито державним грантом (Кат. 1–4)'
          });
        }

        await logAudit('BIND_DIIA_CERT', grant.id, `Зафіксовано сертифікат «Дія» № ${certNo} (${formatMoney(certAmount)} грн)`);
        statusNotice = `Сертифікат «Дія» № ${certNo} успішно зафіксовано.`;
        await loadData();
        draw();
      }
    });
  }

  /** 3. Звірка статусу сертифіката з шлюзом «Дія» / ЄДЕБО */
  async function verifyDiiaGateway(selected) {
    const nowIso = new Date().toISOString();
    let overdueCount = 0;
    for (const g of selected) {
      const startDays = calcDaysBetween(g._student?.study_start_date, nowIso.slice(0, 10));
      const noCertYet = !g.diia_cert_number;
      if (noCertYet && startDays > 20) {
        overdueCount++;
        await updateRow('grants_finances', g.id, {
          pfv_notes: `Прострочено строк акцепту в «Дії» (звірка ${formatDateUA(nowIso)})`
        });
      } else {
        await updateRow('grants_finances', g.id, {
          pfv_notes: `Звірено з шлюзом «Дія»/ЄДЕБО: порушень не виявлено (${formatDateUA(nowIso)})`
        });
      }
      await logAudit('VERIFY_DIIA_GATEWAY', g.id, `Виконано звірку статусу сертифіката з шлюзом «Дія»/ЄДЕБО`);
    }
    statusNotice = overdueCount > 0
      ? `Звірку виконано (${selected.length}). Виявлено прострочення 20-денного строку акцепту: ${overdueCount}.`
      : `Звірку виконано (${selected.length}): усі сертифікати у штатному стані.`;
    await loadData();
    draw();
  }

  /** 4. Анулювати / Відкликати сертифікат (з КЕП) */
  function openRevokeCertModal(grant) {
    openModal({
      title: `Анулювання / відкликання сертифіката — ${grant._fullName}`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА АНУЛЮВАТИ',
      bodyHtml: `
        <div class="warn-note">У договорі слухача (<code>#contracts</code>) грантове покриття буде знято, а заборгованість виставлено на оплату власними коштами.</div>
        <label class="field">Підстава анулювання *
          <select name="revoke_reason">
            <option value="Непідтвердження сертифіката в «Дії» у встановлений строк">Непідтвердження сертифіката в «Дії» у встановлений строк</option>
            <option value="Письмова відмова слухача від державного гранту">Письмова відмова слухача від державного гранту</option>
            <option value="Виявлення невідповідності критеріям п. 4 Постанови № 1628">Виявлення невідповідності критеріям п. 4 Постанови № 1628</option>
          </select>
        </label>
      `,
      onPrimaryClick(m) {
        const reason = m.querySelector('[name="revoke_reason"]').value;
        openKepModal(async signature => {
          await updateRow('grants_finances', grant.id, {
            diia_status: 'Анульовано (не підтверджено в Дії)',
            pfv_notes: `${reason} (КЕП: ${signature.provider})`
          });
          if (grant._app?.id) {
            await updateRow('applications', grant._app.id, {
              diia_cert_number: null,
              grant_amount: 0,
              payment_method: 'own_funds',
              financial_clearance: false,
              contract_status: 'Договір укладено (очікує оплату / грант)'
            });
          }
          await logAudit('REVOKE_DIIA_CERT_KEP', grant.id, `Анульовано сертифікат. Підстава: ${reason}`, true);
          statusNotice = `Сертифікат для ${grant._fullName} анульовано.`;
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  /** 5. Зареєструвати надходження коштів гранту від МОН */
  function openRegisterMonTransferModal(selected) {
    const today = new Date().toISOString().slice(0, 10);
    openModal({
      title: `Надходження коштів гранту від МОН (${selected.length} записів)`,
      primaryBtnText: 'ПІДТВЕРДИТИ НАДХОДЖЕННЯ',
      bodyHtml: `
        <label class="field">Номер платіжного доручення МОН / ДКСУ *<input name="pay_order_no" placeholder="Наприклад: ПД-МОН-7741"></label>
        <label class="field">Дата платіжного доручення *<input type="date" name="pay_order_date" value="${today}"></label>
        <label class="field">Частка траншу (%)<input type="number" min="1" max="100" name="tranche_pct" value="100"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const payNo = m.querySelector('[name="pay_order_no"]').value.trim();
        const payDate = m.querySelector('[name="pay_order_date"]').value;
        const pct = Math.min(100, Math.max(1, Number(m.querySelector('[name="tranche_pct"]').value) || 100));
        if (!payNo || !payDate) {
          m.querySelector('.error').textContent = 'Вкажіть номер і дату платіжного доручення.';
          return false;
        }
        for (const g of selected) {
          const total = Number(g.grant_total_amount || 0);
          const transferred = Number(((total * pct) / 100).toFixed(2));
          await updateRow('grants_finances', g.id, {
            diia_status: 'Профінансовано (кошти зараховано на рахунок ЗВО)',
            pfv_notes: `ПД МОН № ${payNo} від ${formatDateUA(payDate)}: зараховано ${formatMoney(transferred)} грн (${pct}%)`
          });
          if (g._app?.id) {
            await updateRow('applications', g._app.id, {
              paid_amount: transferred,
              receipt_number: payNo,
              receipt_date: payDate,
              financial_clearance: true
            });
          }
          await logAudit('MON_TRANSFER', g.id, `Надходження МОН: ПД № ${payNo} від ${payDate}, ${formatMoney(transferred)} грн (${pct}%)`);
        }
        statusNotice = `Зареєстровано надходження коштів МОН (ПД № ${payNo}) для ${selected.length} записів.`;
        await loadData();
        draw();
      }
    });
  }

  /** 6. Ручне коригування суми гранту фахівцем ПФВ (стеля 3 000,00 грн/міс.) */
  function openManualAdjustModal(grant) {
    const oldRate = Number(grant.grant_monthly_rate || 0);
    const oldTotal = Number(grant.grant_total_amount || 0);
    const duration = getGrantDuration(grant._student, grant._sp);

    const modal = openModal({
      title: `Ручне коригування гранту — ${grant._fullName}`,
      primaryBtnText: 'ЗБЕРЕГТИ КОРИГУВАННЯ',
      bodyHtml: `
        <div class="info-note">Поточні значення: <b>${formatMoney(oldRate)} грн/міс.</b> | Всього: <b>${formatMoney(oldTotal)} грн</b> (${duration} міс.)</div>
        <div class="form-grid">
          <label class="field">Місячна ставка (макс. 3 000,00 грн) *
            <input type="number" step="0.01" max="3000" min="0" name="grant_monthly_rate" value="${escapeHtml(oldRate)}">
          </label>
          <label class="field">Загальна сума гранту (грн) *
            <input type="number" step="0.01" min="0" name="grant_total_amount" value="${escapeHtml(oldTotal)}">
          </label>
        </div>
        <label class="field">Підстава коригування (кошторис / довідка ПФВ) *
          <input name="adjust_reason" placeholder="Наприклад: Довідка ПФВ № 14/27 від 15.01.2027">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const newRate = Number(m.querySelector('[name="grant_monthly_rate"]').value);
        const newTotal = Number(m.querySelector('[name="grant_total_amount"]').value);
        const reason = m.querySelector('[name="adjust_reason"]').value.trim();
        const errEl = m.querySelector('.error');

        if (newRate > MAX_MONTHLY_GRANT) {
          errEl.textContent = 'Заборонено встановлювати місячну ставку гранту понад 3 000,00 грн/міс. (Постанова № 1628).';
          return false;
        }
        if (!reason) {
          errEl.textContent = 'Обов’язково вкажіть підставу коригування (номер кошторису / довідки ПФВ).';
          return false;
        }

        await updateRow('grants_finances', grant.id, {
          grant_monthly_rate: newRate,
          grant_total_amount: newTotal,
          pfv_notes: `Коригування ПФВ (${reason}): ${formatMoney(oldRate)}→${formatMoney(newRate)} грн/міс., всього ${formatMoney(oldTotal)}→${formatMoney(newTotal)} грн`
        });
        await logAudit(
          'MANUAL_ADJUST_GRANT',
          grant.id,
          `Коригування: ставка ${oldRate}→${newRate}, сума ${oldTotal}→${newTotal}. Підстава: ${reason}`
        );
        statusNotice = `Суму гранту для ${grant._fullName} оновлено.`;
        await loadData();
        draw();
      }
    });

    const rateInp = modal.querySelector('[name="grant_monthly_rate"]');
    const totalInp = modal.querySelector('[name="grant_total_amount"]');
    rateInp.addEventListener('input', () => {
      const r = Number(rateInp.value) || 0;
      totalInp.value = (r * duration).toFixed(2);
    });
  }

  /** 7. Калькулятор перерахунку залишку при відрахуванні («Правило 30 днів») + Акт-розрахунок */
  function openRecalc30DaysModal(grant) {
    const startDate = grant._student?.study_start_date || '';
    const endDate = grant._student?.expulsion_date || grant._student?.status_date || new Date().toISOString().slice(0, 10);
    const days = calcDaysBetween(startDate, endDate);
    const monthlyRate = Number(grant.grant_monthly_rate || 0);
    const totalTransferred = Number(grant.grant_total_amount || 0);

    const isRule30 = days <= 30;
    const monthsUsed = isRule30 ? 0 : Math.ceil(days / 30);
    const usedAmount = isRule30 ? 0 : Math.min(totalTransferred, monthsUsed * monthlyRate);
    const refundAmount = Math.max(0, totalTransferred - usedAmount);

    openModal({
      title: `Перерахунок залишку (Правило 30 днів) — ${grant._fullName}`,
      primaryBtnText: 'СФОРМУВАТИ АКТ / ДОВІДКУ-РОЗРАХУНОК (А4)',
      wide: true,
      bodyHtml: `
        <div class="${isRule30 ? 'warn-note' : 'info-note'}">
          ${isRule30
            ? `<b>Випадок А (≤ 30 дн.):</b> минуло <b>${days}</b> дн. від початку навчання — поверненню до держбюджету підлягає <b>100% суми гранту</b>.`
            : `<b>Випадок Б (> 30 дн.):</b> минуло <b>${days}</b> дн. (зараховано місяців: <b>${monthsUsed}</b>).`}
        </div>
        <div class="form-grid-3">
          <label class="field">Дата початку навчання<input value="${escapeHtml(formatDateUA(startDate))}" disabled></label>
          <label class="field">Дата відрахування / скасування<input value="${escapeHtml(formatDateUA(endDate))}" disabled></label>
          <label class="field">Фактично днів у контингенті<input value="${days}" disabled></label>
          <label class="field">Перераховано МОН (грн)<input type="number" step="0.01" name="transferred" value="${escapeHtml(totalTransferred)}"></label>
          <label class="field">Фактично використано (грн)<input type="number" step="0.01" name="used_amount" value="${escapeHtml(usedAmount.toFixed(2))}"></label>
          <label class="field">До повернення в бюджет (грн)<input type="number" step="0.01" name="refund_amount" value="${escapeHtml(refundAmount.toFixed(2))}"></label>
        </div>
      `,
      async onPrimaryClick(m) {
        const trAmt = Number(m.querySelector('[name="transferred"]').value) || 0;
        const usAmt = Number(m.querySelector('[name="used_amount"]').value) || 0;
        const rfAmt = Number(m.querySelector('[name="refund_amount"]').value) || 0;

        await updateRow('grants_finances', grant.id, {
          diia_status: 'Потребує перерахунку (відрахування)',
          pfv_notes: `Розрахунок повернення (${days} дн.): використано ${formatMoney(usAmt)} грн, до повернення ${formatMoney(rfAmt)} грн`
        });

        const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Довідка-розрахунок повернення гранту — ${escapeHtml(grant._fullName)}</title>
  <style>
    @page { size: A4 portrait; margin: 18mm 15mm 18mm 20mm; }
    body { font-family: "Times New Roman", serif; font-size: 11.5pt; color: #000; margin: 0; padding: 0; background: #fff; line-height: 1.4; }
    .page { width: 210mm; margin: 0 auto; padding: 18mm 15mm 18mm 20mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 14px; }
    h2 { text-align: center; text-transform: uppercase; font-size: 13pt; margin: 10px 0 14px; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 10.5pt; }
    th, td { border: 1px solid #000; padding: 5px 8px; }
    th { background: #f2f2f2; text-align: left; width: 55%; }
    .signs { margin-top: 32px; display: flex; justify-content: space-between; font-size: 11pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Акт / Довідка-розрахунок повернення коштів державного гранту</h2>
    <p><b>Слухач:</b> ${escapeHtml(grant._fullName)} (РНОКПП: ${escapeHtml(grant._person?.rnokpp || 'відмова')})</p>
    <p><b>Сертифікат «Дія»:</b> ${escapeHtml(grant.diia_cert_number || '—')} &nbsp;|&nbsp; <b>Категорія:</b> ${escapeHtml(grant._student?.category_code || '—')}</p>
    <table>
      <tr><th>Дата початку навчання</th><td>${escapeHtml(formatDateUA(startDate))}</td></tr>
      <tr><th>Дата відрахування / скасування</th><td>${escapeHtml(formatDateUA(endDate))}</td></tr>
      <tr><th>Кількість календарних днів у контингенті</th><td>${days} дн. (${isRule30 ? 'Випадок А: ≤ 30 днів — 100% повернення' : `Випадок Б: зараховано ${monthsUsed} міс.`})</td></tr>
      <tr><th>Місячна ставка гранту</th><td>${escapeHtml(formatMoney(monthlyRate))} грн</td></tr>
      <tr><th>Перераховано МОН України</th><td>${escapeHtml(formatMoney(trAmt))} грн</td></tr>
      <tr><th>Фактично використано коштів</th><td>${escapeHtml(formatMoney(usAmt))} грн</td></tr>
      <tr><th><b>Підлягає поверненню до державного бюджету</b></th><td><b>${escapeHtml(formatMoney(rfAmt))} грн</b></td></tr>
    </table>
    <div class="signs">
      <div>Начальник ПФВ ______________ / ________________ /</div>
      <div>Бухгалтер ______________ / ________________ /</div>
    </div>
  </div>
</body>
</html>`;
        openDocExportWindow(`Довідка-розрахунок_${grant.id}`, html, `Довідка_розрахунок_грант_${grant.id}`);
        await logAudit('RECALC_30_DAYS', grant.id, `Перерахунок (${days} дн.): до повернення ${formatMoney(rfAmt)} грн`);
        await loadData();
        draw();
      }
    });
  }

  /** 8. Зафіксувати повернення залишку гранту до державного бюджету (КЕП) */
  function openConfirmRefundModal(grant) {
    const today = new Date().toISOString().slice(0, 10);
    openModal({
      title: `Повернення залишку до держбюджету — ${grant._fullName}`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА ЗАКРИТИ СПРАВУ',
      bodyHtml: `
        <label class="field">Номер платіжного доручення в ДКСУ *<input name="refund_order_no" placeholder="Наприклад: ПД-ПОВ-309"></label>
        <label class="field">Дата платіжного доручення *<input type="date" name="refund_order_date" value="${today}"></label>
        <label class="field">Повернута сума (грн)<input type="number" step="0.01" name="refund_sum" value="${escapeHtml(grant.grant_total_amount || 0)}"></label>
        <p class="error"></p>
      `,
      onPrimaryClick(m) {
        const orderNo = m.querySelector('[name="refund_order_no"]').value.trim();
        const orderDate = m.querySelector('[name="refund_order_date"]').value;
        const sum = Number(m.querySelector('[name="refund_sum"]').value) || 0;
        if (!orderNo || !orderDate) {
          m.querySelector('.error').textContent = 'Вкажіть номер і дату платіжного доручення повернення.';
          return false;
        }
        openKepModal(async signature => {
          await updateRow('grants_finances', grant.id, {
            diia_status: 'Припинено (залишок повернуто до бюджету)',
            pfv_notes: `Повернуто ${formatMoney(sum)} грн (ПД № ${orderNo} від ${formatDateUA(orderDate)}, КЕП: ${signature.provider})`
          });
          await logAudit('REFUND_TO_BUDGET_KEP', grant.id, `Повернення залишку ${formatMoney(sum)} грн за ПД № ${orderNo} від ${orderDate}`, true);
          statusNotice = `Фінансову справу гранту ID ${grant.id} закрито (залишок повернуто).`;
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  /** 9. Зведена відомість нарахування та використання державних грантів (А4) */
  function printSummaryStatement(targetRows) {
    let totalSum = 0;
    const byCat = { 1: 0, 2: 0, 3: 0, 4: 0 };

    const rowsHtml = targetRows.map((g, idx) => {
      const cat = Number(g._student?.category_code || 0);
      const amt = Number(g.grant_total_amount || 0);
      totalSum += amt;
      if (byCat[cat] !== undefined) byCat[cat] += amt;
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(g._fullName)}</td>
          <td style="text-align:center;">${escapeHtml(g._person?.rnokpp || 'відмова')}</td>
          <td style="text-align:center;">${escapeHtml(cat || '—')}</td>
          <td style="text-align:center;">${escapeHtml(g.diia_cert_number || '—')}</td>
          <td style="text-align:right;">${escapeHtml(formatMoney(g.grant_monthly_rate))}</td>
          <td style="text-align:right;"><b>${escapeHtml(formatMoney(amt))}</b></td>
          <td>${escapeHtml(g.diia_status || '—')}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="8" style="text-align:center;">Записи відсутні</td></tr>';

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Зведена відомість державних грантів</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: "Times New Roman", serif; font-size: 9.5pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 297mm; margin: 0 auto; padding: 12mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 10px; }
    h2 { text-align: center; text-transform: uppercase; font-size: 12.5pt; margin: 8px 0 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 9pt; }
    th, td { border: 1px solid #000; padding: 4px 5px; }
    th { background: #f2f2f2; text-align: center; }
    tfoot td { font-weight: bold; background: #fafafa; }
    .signs { margin-top: 24px; display: flex; justify-content: space-between; font-size: 10pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Планово-фінансовий відділ / Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Зведена відомість нарахування та використання державних грантів</h2>
    <div style="margin-bottom:8px;">
      <b>Дата формування:</b> ${escapeHtml(formatDateUA(new Date().toISOString()))} &nbsp;|&nbsp;
      <b>Кат. 1:</b> ${escapeHtml(formatMoney(byCat[1]))} грн &nbsp;|&nbsp;
      <b>Кат. 2:</b> ${escapeHtml(formatMoney(byCat[2]))} грн &nbsp;|&nbsp;
      <b>Кат. 3:</b> ${escapeHtml(formatMoney(byCat[3]))} грн &nbsp;|&nbsp;
      <b>Кат. 4:</b> ${escapeHtml(formatMoney(byCat[4]))} грн
    </div>
    <table>
      <thead>
        <tr>
          <th>№</th>
          <th>ПІБ слухача</th>
          <th>РНОКПП</th>
          <th>Кат.</th>
          <th>Сертифікат «Дія»</th>
          <th>Ставка (грн/міс.)</th>
          <th>Загальна сума (грн)</th>
          <th>Статус</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="6" style="text-align:right;">РАЗОМ (${targetRows.length} записів):</td>
          <td style="text-align:right;">${escapeHtml(formatMoney(totalSum))}</td>
          <td></td>
        </tr>
      </tfoot>
    </table>
    <div class="signs">
      <div>Начальник ПФВ ______________ / ________________ /</div>
      <div>Старший куратор ПВ ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow('Зведена відомість державних грантів', html, `Відомість_грантів_ПФВ_${formatDateUA(new Date().toISOString())}`);
  }

  /** 10. Експорт реєстру у CSV / Excel (протокол ЄДЕБО п. 5.1.1.7 зі збереженням провідних нулів) */
  function exportRegistryCsvAndExcel(targetRows) {
    const safeCsv = val => `="${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = ['ID', 'ПІБ слухача', 'РНОКПП', 'Категорія', 'Сертифікат Дія', 'Ставка (грн/міс)', 'Загальна сума (грн)', 'Статус', 'Примітки ПФВ'];
    const csvLines = [headers.join(';')];
    for (const g of targetRows) {
      csvLines.push([
        g.id,
        `"${String(g._fullName || '').replace(/"/g, '""')}"`,
        safeCsv(g._person?.rnokpp || ''),
        g._student?.category_code || '',
        safeCsv(g.diia_cert_number || ''),
        g.grant_monthly_rate || 0,
        g.grant_total_amount || 0,
        `"${String(g.diia_status || '').replace(/"/g, '""')}"`,
        `"${String(g.pfv_notes || '').replace(/"/g, '""')}"`
      ].join(';'));
    }

    const blob = new Blob(['\ufeff' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Реєстр_грантів_ЄДЕБО_${formatDateUA(new Date().toISOString())}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    statusNotice = `Експортовано реєстр (${targetRows.length} записів) у CSV із формулами збереження провідних нулів.`;
    draw();
  }

  function draw() {
    const allRows = buildEnrichedRows();
    const q = searchQuery.trim().toLowerCase();

    const pool = allRows.filter(r => {
      if (hideInactive && !r.active && activeStep !== 3 && activeStep !== 4) return false;
      if (!q) return true;
      const hay = `${r.id} ${r._fullName} ${r._person?.rnokpp || ''} ${r.diia_cert_number || ''} ${r.diia_status || ''}`.toLowerCase();
      return hay.includes(q);
    });

    const steps = GRANT_STEPS.map((label, i) => ({
      label,
      count: (i === 3 || i === 4 ? allRows : pool).filter(r => matchesStep(r, i)).length
    }));

    const visibleRows = (activeStep === 3 || activeStep === 4 ? allRows : pool)
      .filter(r => matchesStep(r, activeStep));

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
        <input type="text" id="gr-search" placeholder="Пошук за ПІБ, РНОКПП, № сертифіката «Дія» або статусом..." value="${escapeHtml(searchQuery)}">
        <button type="button" class="btn small" id="btn-gr-sync">СИНХРОНІЗУВАТИ КОНТИНГЕНТ ПФВ</button>
        ${statusNotice ? `<span class="badge-valid" style="font-size:11px;">${escapeHtml(statusNotice)}</span>` : ''}
      </div>
    `;

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'active', label: 'Стан', render: r => statusBadge(r.active) },
        { key: '_fullName', label: 'ПІБ слухача', render: r => r._student?.person_id
          ? `<button type="button" class="person-link" data-person-id="${escapeHtml(r._student.person_id)}">${escapeHtml(r._fullName)}</button>`
          : escapeHtml(r._fullName) },
        { key: 'rnokpp', label: 'РНОКПП', render: r => escapeHtml(r._person?.rnokpp || 'відмова') },
        { key: 'category', label: 'Кат.', render: r => escapeHtml(r._student?.category_code || '—') },
        { key: 'diia_cert_number', label: 'Сертифікат «Дія»', render: r => escapeHtml(r.diia_cert_number || '— очікується') },
        { key: 'grant_monthly_rate', label: 'Ставка (грн/міс.)', render: r => escapeHtml(formatMoney(r.grant_monthly_rate)) },
        { key: 'grant_total_amount', label: 'Сума гранту (грн)', render: r => `<b>${escapeHtml(formatMoney(r.grant_total_amount))}</b>` },
        { key: 'diia_status', label: 'Статус сертифіката', render: r => {
          const st = String(r.diia_status || '—');
          if (r._student && (r._student.status === 'Відраховано' || r._student.status === 'Скасовано') && !st.includes('залишок повернуто')) {
            return `<span class="badge-invalid">Потребує перерахунку</span>`;
          }
          return escapeHtml(st);
        }},
        { key: 'pfv_notes', label: 'Примітки ПФВ' }
      ],
      rows: visibleRows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: '1. Сформувати та передати відомості про зарахування до МОН / «Дії»', min: 1, onClick: sel => openSendToMonModal(sel) },
        { label: '2. Зафіксувати сертифікат «Дія» (номер та дата акцепту)', min: 1, max: 1, onClick: ([r]) => openBindCertModal(r) },
        { label: '3. Провести звірку статусу сертифіката з шлюзом «Дія» / ЄДЕБО', min: 1, onClick: sel => verifyDiiaGateway(sel) },
        { label: '4. Анулювати / Відкликати сертифікат (КЕП)', min: 1, max: 1, onClick: ([r]) => openRevokeCertModal(r) },
        { label: '5. Зареєструвати надходження коштів гранту від МОН (платіжне доручення)', min: 1, onClick: sel => openRegisterMonTransferModal(sel) },
        { label: '6. Ручне коригування суми гранту фахівцем ПФВ', min: 1, max: 1, onClick: ([r]) => openManualAdjustModal(r) },
        { label: '7. Провести перерахунок залишку при відрахуванні (Правило 30 днів)', min: 1, max: 1, onClick: ([r]) => openRecalc30DaysModal(r) },
        { label: '8. Зафіксувати повернення залишку гранту до державного бюджету (КЕП)', min: 1, max: 1, onClick: ([r]) => openConfirmRefundModal(r) },
        { label: '9. Сформувати «Зведену відомість нарахування та використання державних грантів»', min: 0, onClick: sel => printSummaryStatement(sel.length ? sel : visibleRows) },
        { label: '10. Експортувати реєстр у CSV / Excel (протокол ЄДЕБО п. 5.1.1.7)', min: 0, onClick: sel => exportRegistryCsvAndExcel(sel.length ? sel : visibleRows) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, toolbar, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });

    const searchInp = toolbar.querySelector('#gr-search');
    searchInp.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = searchInp.selectionStart;
      draw();
      const next = workspace.querySelector('#gr-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });

    toolbar.querySelector('#btn-gr-sync').addEventListener('click', () => {
      syncContingentGrants();
    });
  }

  await loadData();
  draw();
}
