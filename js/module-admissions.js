import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal, bindPersonLinks, openPersonCardModal } from './ui-components.js';
import { openPersonFormModal } from './module-persons.js';

const APP_STATUSES = [
  'Усі',
  'Заява надійшла з сайту',
  'Затримано',
  'Зареєстровано',
  'Допущено',
  'Рекомендовано',
  'До наказу',
  'Відмова'
];

const CONTRACT_STEPS = [
  'Усі',
  'Очікує укладення договору',
  'Договір укладено (очікує оплату / грант)',
  'Покрито державним грантом (Кат. 1–4)',
  'Оплачено (допущено до наказу)',
  'Договір розірвано / Анульовано'
];

const FOURTH_SUBJECTS = [
  'Історія України',
  'Українська література',
  'Біологія',
  'Географія',
  'Фізика',
  'Хімія',
  'Іноземна мова'
];

const FOREIGN_LANGUAGES = ['Англійська', 'Німецька', 'Французька', 'Іспанська'];

const PROJECT_CATEGORIES_TEXT = [
  { code: 1, text: '1) житель тимчасово окупованої Російською Федерацією території України, території активних бойових дій або території можливих бойових дій (наказ Мінрозвитку від 28.02.2025 № 376), який не зміг взяти участь у вступній кампанії;' },
  { code: 2, text: '2) особа, позбавлена особистої свободи внаслідок збройної агресії проти України, після її звільнення;' },
  { code: 3, text: '3) особа, звільнена з військової служби усіх категорій після 24 лютого 2022 р.;' },
  { code: 4, text: '4) громадянин України, який проходить військову службу, має можливість, бажання і згоду командування;' },
  { code: 5, text: '5) громадянин України, який повернувся з-за кордону;' },
  { code: 6, text: '6) громадянин України, який перебуває за кордоном;' },
  { code: 7, text: '7) особа, зареєстрована для участі в НМТ, яка не з’явилася на тестування (не належить до пп. 1–5);' },
  { code: 8, text: '8) особа, яка неуспішно склала національний мультипредметний тест (НМТ);' },
  { code: 9, text: '9) випускник останнього року навчання закладу загальної середньої освіти, професійної освіти, фахової передвищої освіти.' }
];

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

function addMonthsToDate(dateStr, months) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  d.setMonth(d.getMonth() + Number(months || 6));
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatMoney(val) {
  const num = Number(val);
  if (Number.isNaN(num)) return '—';
  return num.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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

async function logAudit(moduleName, actionType, recordId, newValue, kepUsed = false) {
  try {
    await insertRow('audit_logs', {
      module_name: moduleName,
      record_id: String(recordId),
      action_type: actionType,
      new_value: newValue,
      user_full_name: 'Ісіков Ярослав Андрійович',
      kep_signature_used: kepUsed
    });
  } catch {
    // не блокує основну дію
  }
}

/* SQL-підказка для Supabase (виконати один раз у SQL Editor за потреби):
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS originals_submitted BOOLEAN DEFAULT FALSE;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS contract_number TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS contract_date DATE;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS contract_status TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS contract_monthly_rate NUMERIC;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS contract_total_amount NUMERIC;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payer_type TEXT DEFAULT 'self';
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payer_name TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payer_passport TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payer_address TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payer_rnokpp TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payer_phone TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payer_iban TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payer_bank TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payment_method TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS payment_schedule TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS receipt_date DATE;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS receipt_number TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS paid_amount NUMERIC DEFAULT 0;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS diia_cert_number TEXT;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS grant_amount NUMERIC DEFAULT 0;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS financial_clearance BOOLEAN DEFAULT FALSE;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS contract_terminated BOOLEAN DEFAULT FALSE;
   ALTER TABLE applications ADD COLUMN IF NOT EXISTS contract_terminated_reason TEXT;
*/

export async function renderAdmissionsModule(workspace, route) {
  const pageTitle = route === 'contracts'
    ? 'Контракти та оплата'
    : 'Заяви на вступ';

  let apps = [];
  let persons = [];
  let categories = [];
  let privs = [];
  let studyPlans = [];
  let students = [];
  let disciplines = [];
  let activeStep = 0;
  let hideInactive = true;

  async function loadData() {
    const [aRes, pRes, cRes, prRes, spRes, sRes, dRes] = await Promise.all([
      supabase.from('applications').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('ref_project_categories').select('*').order('code'),
      supabase.from('privileged_categories').select('*, ref_project_categories(code, short_name, eligible_for_grant)'),
      supabase.from('study_plans').select('*').order('plan_name'),
      supabase.from('students_pv').select('id, person_id, application_id'),
      supabase.from('disciplines').select('*')
    ]);
    if (aRes.error) throw aRes.error;
    apps = aRes.data || [];
    persons = pRes.data || [];
    categories = cRes.data || [];
    privs = prRes.data || [];
    studyPlans = spRes.data || [];
    students = sRes.data || [];
    disciplines = dRes.data || [];
  }

  function hasStudentCard(app) {
    return students.some(s =>
      Number(s.application_id) === Number(app.id) ||
      Number(s.person_id) === Number(app.person_id)
    );
  }

  function getConfirmedPrivsForPerson(personId) {
    return privs.filter(pr =>
      Number(pr.person_id) === Number(personId) &&
      pr.is_confirmed === true
    );
  }

  function getPrivilegeDoc(personId, categoryCode) {
    return privs.find(pr =>
      Number(pr.person_id) === Number(personId) &&
      Number(pr.category_code) === Number(categoryCode)
    );
  }

  function openApplicationModal(row = null, draftState = null) {
    const state = draftState || row || {};
    const pOptions = persons.map(p =>
      `<option value="${escapeHtml(p.id)}" ${Number(state.person_id) === Number(p.id) ? 'selected' : ''}>[${p.id}] ${escapeHtml(personName(p))} (${escapeHtml(p.rnokpp || p.id_doc_number || '')})</option>`).join('');
    const activePlans = studyPlans.filter(sp => {
      const st = sp.status || (sp.is_blocked ? 'Заблокована' : sp.is_approved ? 'Діюча' : 'Формується');
      return st === 'Діюча' || Number(sp.id) === Number(state.study_plan_id);
    });
    const spOptions = activePlans.map(sp =>
      `<option value="${escapeHtml(sp.id)}" ${Number(state.study_plan_id) === Number(sp.id) ? 'selected' : ''}>${escapeHtml(sp.plan_name)} (${escapeHtml(sp.duration_months)} міс.)</option>`).join('');
    const subjOptions = FOURTH_SUBJECTS.map(s =>
      `<option value="${s}" ${state.elective_subject === s ? 'selected' : ''}>${s}</option>`).join('');
    const langOptions = FOREIGN_LANGUAGES.map(l =>
      `<option value="${l}" ${state.elective_lang_detail === l ? 'selected' : ''}>${l}</option>`).join('');

    const isContractSelected = !state.funding_source || state.funding_source.includes('фізичних') || state.funding_source === 'Контракт';

    const modal = openModal({
      title: row ? `Редагування заяви (ID: ${row.id})` : 'Створення заяви на вступ (ПВ)',
      primaryBtnText: 'ЗБЕРЕГТИ ЗАЯВУ',
      wide: true,
      bodyHtml: `
        <div class="inline-actions">
          <button type="button" class="btn small secondary" id="btn-goto-persons">+ Створити нову картку ФО</button>
          <button type="button" class="btn small secondary" id="btn-open-person-card" style="display:none;">Відкрити картку ФО (пільги)</button>
        </div>
        <div class="form-grid">
          <label class="field">Фізична особа *
            <select name="person_id">
              <option value="">— оберіть особу —</option>
              ${pOptions}
            </select>
          </label>
          <label class="field">Категорія учасника проєкту (1–9) *
            <select name="category_code" disabled>
              <option value="">— спочатку оберіть особу —</option>
            </select>
          </label>
          <label class="field">Освітня програма *
            <select name="study_plan_id">${spOptions || '<option value="">— діючі програми відсутні —</option>'}</select>
          </label>
          <label class="field">Форма підготовки *
            <select name="study_form">
              <option value="Денна" ${state.study_form === 'Денна' ? 'selected' : ''}>Денна</option>
              <option value="Дистанційна" ${state.study_form === 'Дистанційна' ? 'selected' : ''}>Дистанційна</option>
            </select>
          </label>
          <label class="field">Джерело фінансування *
            <select name="funding_source">
              <option value="Кошти фізичних та/або юридичних осіб" ${isContractSelected ? 'selected' : ''}>Кошти фізичних та/або юридичних осіб</option>
              <option value="Кошти державного бюджету" ${!isContractSelected ? 'selected' : ''}>Кошти державного бюджету</option>
            </select>
          </label>
          <label class="field">Хвиля зарахування *
            <select name="enrollment_wave">
              <option value="До 1 грудня" ${state.enrollment_wave === 'До 1 грудня' ? 'selected' : ''}>До 1 грудня</option>
              <option value="До 1 березня" ${state.enrollment_wave === 'До 1 березня' ? 'selected' : ''}>До 1 березня</option>
            </select>
          </label>
          <label class="field">4-й предмет на вибір *
            <select name="elective_subject">${subjOptions}</select>
          </label>
          <label class="field" id="lang-wrap" style="display:${state.elective_subject === 'Іноземна мова' ? 'block' : 'none'};">Конкретна іноземна мова *
            <select name="elective_lang_detail">${langOptions}</select>
          </label>
        </div>
        <div id="priv-funding-hint"></div>
        <label class="checkbox-inline"><input type="checkbox" name="needs_dormitory" ${state.needs_dormitory ? 'checked' : ''}> Потребує гуртожиток</label>
        <div class="warn-note">
          <label class="checkbox-inline" style="margin:0;">
            <input type="checkbox" name="eligibility_checked" ${state.eligibility_checked ? 'checked' : ''}>
            <b>Підтвердження п. 12 Постанови № 1628:</b> особа раніше не навчалася на ПВ та не здобувала вищу освіту.
          </label>
        </div>
        <div id="student-check-msg"></div>
        <p class="error" id="app-form-error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#app-form-error');
        const person_id = val('person_id');
        const category_code = val('category_code');
        const eligibility_checked = m.querySelector('[name="eligibility_checked"]').checked;
        const elective_subject = val('elective_subject');
        const elective_lang_detail = elective_subject === 'Іноземна мова' ? val('elective_lang_detail') : null;

        if (!person_id) { errEl.textContent = 'Оберіть фізичну особу.'; return false; }
        if (!category_code) {
          errEl.textContent = 'У картці ФО відсутні підтверджені категорії учасника проєкту (п. 4 Постанови № 1628).';
          return false;
        }
        if (!eligibility_checked) { errEl.textContent = 'Необхідно підтвердити обмеження за п. 12 Постанови № 1628.'; return false; }

        if (!row) {
          const { data: existing } = await supabase.from('students_pv').select('id, status').eq('person_id', person_id);
          if (existing && existing.length > 0) {
            errEl.textContent = `Увага! Особа вже має активну картку слухача ПВ (ID: ${existing[0].id}). Повторне зарахування заборонено (п. 12).`;
            return false;
          }
        }

        const payload = {
          person_id: Number(person_id),
          category_code: Number(category_code),
          study_plan_id: Number(val('study_plan_id')) || null,
          study_form: val('study_form'),
          funding_source: val('funding_source'),
          enrollment_wave: val('enrollment_wave'),
          elective_subject,
          elective_lang_detail,
          needs_dormitory: m.querySelector('[name="needs_dormitory"]').checked,
          eligibility_checked: true,
          status: row ? row.status : 'Зареєстровано'
        };

        if (row) {
          await updateRow('applications', row.id, payload);
          await logAudit('applications', 'UPDATE_APP', row.id, 'Оновлено заяву на вступ');
        } else {
          const created = await insertRow('applications', payload);
          await logAudit('applications', 'CREATE_APP', created.id, `Створено заяву для особи ID ${person_id}`);
        }
        await loadData();
        draw();
      }
    });

    const personSel = modal.querySelector('[name="person_id"]');
    const catSel = modal.querySelector('[name="category_code"]');
    const planSel = modal.querySelector('[name="study_plan_id"]');
    const subjSel = modal.querySelector('[name="elective_subject"]');
    const langWrap = modal.querySelector('#lang-wrap');
    const fundingSel = modal.querySelector('[name="funding_source"]');
    const hintEl = modal.querySelector('#priv-funding-hint');
    const checkMsg = modal.querySelector('#student-check-msg');
    const btnOpenCard = modal.querySelector('#btn-open-person-card');

    const syncElectivesForPlan = (planId, preferredSubj = null) => {
      const planDiscs = disciplines.filter(d =>
        Number(d.study_plan_id) === Number(planId) &&
        (d.component_kind === 'Вибірковий предмет (НМТ)' || (d.is_required === false && !['Українська мова', 'Математика', 'Історія України'].includes(d.subject_name)))
      );
      if (planDiscs.length > 0) {
        const names = planDiscs.map(d => d.subject_name);
        subjSel.innerHTML = names.map(n =>
          `<option value="${escapeHtml(n)}" ${preferredSubj === n ? 'selected' : ''}>${escapeHtml(n)}</option>`
        ).join('');
      } else {
        subjSel.innerHTML = subjOptions;
        if (preferredSubj) subjSel.value = preferredSubj;
      }
      langWrap.style.display = subjSel.value === 'Іноземна мова' ? 'block' : 'none';
    };

    const updateFundingHint = (catCode) => {
      const code = Number(catCode);
      if (!code) {
        hintEl.innerHTML = '';
        return;
      }
      if (code >= 1 && code <= 4) {
        fundingSel.value = 'Кошти фізичних та/або юридичних осіб';
        hintEl.innerHTML = '<div class="info-note">Категорії 1–4 мають право на державний грант (до 3000 грн/міс.) та споживчу допомогу при навчанні на денній формі за кошти фізосіб.</div>';
      } else {
        hintEl.innerHTML = '<div class="warn-note">Без права на державний грант (за рахунок коштів фізосіб/юросіб або держбюджету за наявності місць).</div>';
      }
    };

    const syncCategoriesForPerson = (preferredCode = null) => {
      const pid = personSel.value;
      btnOpenCard.style.display = pid ? 'inline-block' : 'none';
      if (!pid) {
        catSel.innerHTML = '<option value="">— спочатку оберіть особу —</option>';
        catSel.disabled = true;
        hintEl.innerHTML = '';
        return;
      }
      const confirmed = getConfirmedPrivsForPerson(pid);
      if (confirmed.length === 0) {
        catSel.innerHTML = '<option value="">— підтверджені пільги відсутні —</option>';
        catSel.disabled = true;
        hintEl.innerHTML = '<div class="warn-note" style="color:#d32f2f;">У картці ФО відсутні підтверджені категорії учасника проєкту (п. 4 Постанови № 1628). Відкрийте картку ФО для внесення й підтвердження.</div>';
        return;
      }
      catSel.disabled = false;
      catSel.innerHTML = confirmed.map(pr => {
        const code = pr.ref_project_categories?.code || pr.category_code;
        const name = pr.ref_project_categories?.short_name || '';
        const selected = preferredCode && Number(preferredCode) === Number(code) ? 'selected' : '';
        return `<option value="${escapeHtml(code)}" ${selected}>${escapeHtml(code)} — ${escapeHtml(name)}</option>`;
      }).join('');
      updateFundingHint(catSel.value);
    };

    syncCategoriesForPerson(state.category_code);
    syncElectivesForPlan(planSel.value, state.elective_subject);

    const getDraft = () => {
      const val = name => modal.querySelector(`[name="${name}"]`)?.value.trim() || '';
      return {
        person_id: val('person_id'),
        category_code: val('category_code'),
        study_plan_id: val('study_plan_id'),
        study_form: val('study_form'),
        funding_source: val('funding_source'),
        enrollment_wave: val('enrollment_wave'),
        elective_subject: val('elective_subject'),
        elective_lang_detail: val('elective_lang_detail'),
        needs_dormitory: modal.querySelector('[name="needs_dormitory"]').checked,
        eligibility_checked: modal.querySelector('[name="eligibility_checked"]').checked
      };
    };

    modal.querySelector('#btn-goto-persons').addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const savedDraft = getDraft();
      modal.remove();

      openPersonFormModal({
        row: null,
        categories,
        onSaved: async newPerson => {
          await loadData();
          savedDraft.person_id = newPerson.id;
          openApplicationModal(row, savedDraft);
        }
      });
    });

    btnOpenCard.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const pid = personSel.value;
      if (!pid) return;
      modal.remove();
      openPersonCardModal(pid, {
        onRefresh: async () => { await loadData(); }
      });
    });

    catSel.addEventListener('change', () => updateFundingHint(catSel.value));
    planSel.addEventListener('change', () => syncElectivesForPlan(planSel.value, subjSel.value));
    subjSel.addEventListener('change', () => {
      langWrap.style.display = subjSel.value === 'Іноземна мова' ? 'block' : 'none';
    });

    personSel.addEventListener('change', async () => {
      syncCategoriesForPerson();
      checkMsg.innerHTML = '';
      if (!personSel.value) return;
      const { data: existing } = await supabase.from('students_pv').select('id').eq('person_id', personSel.value);
      if (existing && existing.length > 0) {
        checkMsg.innerHTML = `<div class="warn-note" style="color:#d32f2f;">Знайдено існуючу картку слухача ПВ (ID: ${existing[0].id})!</div>`;
      }
    });
  }

  /**
   * Позначка «Подано оригінали документів» (ОД) — блокуюча для наказу.
   */
  function openOriginalsSubmittedModal(selected) {
    const allowed = selected.filter(a => a.status === 'Рекомендовано' || a.status === 'Допущено');
    if (allowed.length === 0) {
      alert('Позначку «Подано оригінали документів» можна встановлювати лише для заяв у статусі «Допущено» або «Рекомендовано».');
      return;
    }

    const allChecked = allowed.every(a => a.originals_submitted === true);
    openModal({
      title: `Подано оригінали документів (${allowed.length} заяв)`,
      primaryBtnText: 'ЗБЕРЕГТИ',
      bodyHtml: `
        <div class="info-note">Обрано заяв для оновлення: <b>${allowed.length}</b> (у статусі «Допущено» / «Рекомендовано»).</div>
        <label class="checkbox-inline" style="margin:10px 0;">
          <input type="checkbox" name="originals_submitted" ${allChecked ? 'checked' : ''}>
          <b>Подано оригінали документів</b>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const val = m.querySelector('[name="originals_submitted"]').checked;
        for (const a of allowed) {
          await updateRow('applications', a.id, { originals_submitted: val });
          await logAudit(
            'applications',
            'ORIGINALS_SUBMITTED',
            a.id,
            `Позначка «ОД» для заяви № ${a.id}: ${val ? 'Так' : 'Ні'}`
          );
        }
        await loadData();
        draw();
      }
    });
  }

  /**
   * Анулювати останній статус заяви (відкат на 1 крок назад за логікою ЄДЕБО).
   */
  function openRollbackStatusModal(app) {
    let prevStatus = null;
    if (app.status === 'До наказу') {
      if (hasStudentCard(app)) {
        alert('Анулювання статусу «До наказу» категорично заборонено: по заяві вже сформовано картку слухача (СКЗ).');
        return;
      }
      prevStatus = 'Рекомендовано';
    } else if (app.status === 'Рекомендовано') {
      prevStatus = 'Допущено';
    } else if (app.status === 'Допущено' || app.status === 'Відмова') {
      prevStatus = 'Зареєстровано';
    } else if (app.status === 'Зареєстровано' || app.status === 'Затримано') {
      prevStatus = 'Заява надійшла з сайту';
    } else {
      alert('Початковий статус заяви не може бути анульований.');
      return;
    }

    openModal({
      title: 'Анулювати останній статус',
      primaryBtnText: 'ПІДТВЕРДИТИ',
      bodyHtml: `
        <p>Ви дійсно бажаєте анулювати поточний статус <b>"${escapeHtml(app.status)}"</b> та повернути заяву <b>№ ${escapeHtml(app.id)}</b> у статус <b>"${escapeHtml(prevStatus)}"</b>?</p>
        ${app.status === 'До наказу' ? '<div class="warn-note" style="margin-top:8px;">Увага: номер і дата наказу будуть очищені.</div>' : ''}
      `,
      async onPrimaryClick() {
        const patch = { status: prevStatus };
        if (app.status === 'До наказу') {
          patch.order_number = null;
          patch.order_date = null;
        }
        await updateRow('applications', app.id, patch);
        await logAudit(
          'applications',
          'ROLLBACK_STATUS',
          app.id,
          `Анульовано статус «${app.status}» -> повернуто у «${prevStatus}»`
        );
        await loadData();
        draw();
      }
    });
  }

  /**
   * Генерація друкованої форми «Заява про вступ на підготовче відділення»
   * (Форма № Н-1.01.1.1, адаптована під Постанову КМУ № 1628).
   */
  function generateApplicationPrintForm(app) {
    const p = persons.find(x => Number(x.id) === Number(app.person_id)) || {};
    const priv = getPrivilegeDoc(app.person_id, app.category_code);
    const fullName = personName(p);

    const isDay = String(app.study_form || '').toLowerCase().includes('ден');
    const isRemote = String(app.study_form || '').toLowerCase().includes('дистанц');
    const isBudget = String(app.funding_source || '').toLowerCase().includes('бюджет');
    const isContract = !isBudget;

    const electiveStr = app.elective_subject === 'Іноземна мова' && app.elective_lang_detail
      ? `${app.elective_subject} (${app.elective_lang_detail})`
      : (app.elective_subject || '—');

    const privDocDetails = priv
      ? `${priv.confirm_doc_name || 'Підтвердний документ'}${priv.confirm_doc_number ? ` № ${priv.confirm_doc_number}` : ''}${priv.is_confirmed ? ' (підтверджено)' : ''}`
      : '—';

    const catItemsHtml = PROJECT_CATEGORIES_TEXT.map(item =>
      `<div class="cb-item">${Number(app.category_code) === item.code ? '☑' : '☐'} ${escapeHtml(item.text)}</div>`
    ).join('');

    const eduTypeLower = String(p.edu_doc_type || '').toLowerCase();
    const isEduCert = eduTypeLower.includes('довідк');
    const isEduRegistry = !isEduCert && Boolean(p.edu_doc_number);

    const passportStr = [
      p.id_doc_type || 'Паспорт',
      p.id_doc_series ? `серія ${p.id_doc_series}` : '',
      p.id_doc_number ? `№ ${p.id_doc_number}` : '',
      p.id_doc_issue_date ? `виданий ${formatDateUA(p.id_doc_issue_date)}` : '',
      p.id_doc_issued_by || ''
    ].filter(Boolean).join(', ') || '—';

    const rnokppStr = p.rnokpp_refusal
      ? 'відмітка про відмову'
      : (p.rnokpp || '—');

    const genderLower = String(p.gender || '').toLowerCase();
    const isMale = genderLower.startsWith('чол');
    const isFemale = genderLower.startsWith('жін');
    const isUkraine = !p.citizenship || String(p.citizenship).toLowerCase().includes('україн');

    const createdDateStr = formatDateUA(app.created_at || new Date().toISOString());

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Заява № ${escapeHtml(app.id)} — Форма № Н-1.01.1.1</title>
  <style>
    @page { size: A4; margin: 12mm 12mm 12mm 18mm; }
    body { font-family: "Times New Roman", Times, serif; font-size: 10.5pt; line-height: 1.25; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 12mm 12mm 12mm 18mm; box-sizing: border-box; }
    @media print { .page { width: auto; min-height: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .approval-block { width: 58%; margin-left: auto; font-size: 9pt; text-align: left; margin-bottom: 10px; line-height: 1.2; }
    .form-code { text-align: right; font-weight: bold; font-size: 9.5pt; margin-bottom: 10px; }
    .header-block { width: 62%; margin-left: auto; margin-bottom: 12px; }
    .title { text-align: center; font-weight: bold; font-size: 13pt; text-transform: uppercase; margin: 10px 0 8px 0; }
    p { margin: 4px 0; text-align: justify; }
    .val { font-weight: bold; text-decoration: underline; }
    .hint { display: block; text-align: center; font-size: 8pt; color: #222; margin-top: 1px; margin-bottom: 4px; }
    .hint-inline { font-size: 8.5pt; color: #222; }
    .section-title { font-weight: bold; margin-top: 8px; margin-bottom: 3px; }
    .cb-item { margin: 2px 0 2px 8px; text-align: justify; font-size: 9.5pt; }
    table.grid { width: 100%; border-collapse: collapse; margin: 6px 0; font-size: 9.5pt; }
    table.grid th, table.grid td { border: 1px solid #000; padding: 3px 6px; vertical-align: top; }
    table.grid th { text-align: center; font-weight: bold; background: #f7f7f7; }
    .sign-table { width: 100%; border-collapse: collapse; margin-top: 14px; margin-bottom: 10px; }
    .sign-table td { vertical-align: bottom; padding: 3px 0; }
    .small-text { font-size: 8.8pt; line-height: 1.2; }
    .notes { font-size: 8.5pt; line-height: 1.2; margin-top: 8px; border-top: 1px solid #000; padding-top: 5px; }
    .notes ol { margin: 3px 0 0 16px; padding: 0; }
    .notes li { margin-bottom: 2px; text-align: justify; }
  </style>
</head>
<body>
  <div class="page">
    <div class="approval-block">
      Зразок адаптовано відповідно до<br>
      Порядку реалізації експериментального проекту підготовки слухачів підготовчого відділення «Відкритий шлях до вищої освіти» у закладах вищої освіти,<br>
      затвердженого постановою Кабінету Міністрів України<br>
      від 10 грудня 2025 р. № 1628 (із змінами, внесеними постановою КМ від 20 травня 2026 р. № 635)
    </div>

    <div class="form-code">Форма № Н-1.01.1.1 (адаптована для підготовчого відділення) | Заява № ${escapeHtml(app.id)}</div>

    <div class="header-block">
      <p>Ректору <span class="val">Державного торговельно-економічного університету</span></p>
      <span class="hint">(найменування закладу вищої освіти)</span>
      <p>вступника <span class="val">${escapeHtml(fullName)}</span></p>
      <span class="hint">(прізвище, власне ім’я, по батькові (за наявності))</span>
    </div>

    <div class="title">Заява</div>

    <p>
      Прошу зарахувати мене слухачем підготовчого відділення <strong>«Відкритий шлях до вищої освіти»</strong>
      за ${isDay ? '☑' : '☐'} денною &nbsp;&nbsp; ${isRemote ? '☑' : '☐'} дистанційною формою підготовки.
    </p>

    <p>
      <strong>Навчальний предмет на вибір:</strong> <span class="val">${escapeHtml(electiveStr)}</span><br>
      <span class="hint-inline">(у разі обрання іноземної мови — додатково зазначається конкретна мова)</span>
    </p>

    <div class="section-title">Джерело фінансування:</div>
    <div class="cb-item">${isBudget ? '☑' : '☐'} за рахунок коштів державного бюджету (у визначених Порядком випадках)</div>
    <div class="cb-item">${isContract ? '☑' : '☐'} за рахунок коштів фізичних та/або юридичних осіб
      <span class="hint-inline">(у разі навчання за денною формою для категорій, визначених пп. 1–4 п. 4 Порядку, — з правом отримання державного гранта на навчання, компенсації проживання у гуртожитку та споживчої допомоги)</span>
    </div>

    <div class="section-title">Категорія учасника експериментального проекту (відмітити відповідну):</div>
    ${catItemsHtml}

    <p style="margin-top:5px;">
      Реквізити або відомості про надання електронних копій оригіналів документів, що підтверджують належність до зазначеної категорії:
      <span class="val">${escapeHtml(privDocDetails)}</span>
    </p>

    <div class="section-title">Про себе повідомляю:</div>

    <p>
      Підтверджую, що раніше <strong>не навчався(лася)</strong> на підготовчому відділенні та <strong>не набував(ла)</strong> статусу здобувача вищої освіти на першому або другому рівні вищої освіти:
      &nbsp;${app.eligibility_checked ? '☑' : '☐'} так &nbsp; ${!app.eligibility_checked ? '☑' : '☐'} ні.
    </p>

    <p>
      <strong>Документ про освіту:</strong><br>
      ${isEduRegistry ? '☑' : '☐'} реквізити містяться в Реєстрі документів про освіту ЄДЕБО: <span class="val">${isEduRegistry ? escapeHtml(`${p.edu_doc_type || ''} ${p.edu_doc_number || ''}`.trim()) : '________________'}</span><br>
      ${isEduCert ? '☑' : '☐'} надано довідку про навчання на останньому році навчання: <span class="val">${isEduCert ? escapeHtml(`${p.edu_doc_type || ''} ${p.edu_doc_number || ''}`.trim()) : '________________'}</span>
    </p>

    <table class="grid">
      <tr>
        <th style="width: 30%;">Показник</th>
        <th style="width: 70%;">Відомості про вступника</th>
      </tr>
      <tr>
        <td>Дата народження</td>
        <td>${escapeHtml(formatDateUA(p.birth_date))}</td>
      </tr>
      <tr>
        <td>Паспортні дані</td>
        <td>${escapeHtml(passportStr)}</td>
      </tr>
      <tr>
        <td>РНОКПП (за наявності)</td>
        <td>${escapeHtml(rnokppStr)}</td>
      </tr>
      <tr>
        <td>Стать / Громадянство</td>
        <td>${isMale ? '☑' : '☐'} чоловіча &nbsp; ${isFemale ? '☑' : '☐'} жіноча &nbsp; | &nbsp; Громадянство: ${isUkraine ? '☑ Україна' : `☐ Україна / інша: ${escapeHtml(p.citizenship || '')}`}</td>
      </tr>
      <tr>
        <td>Поселення в гуртожиток</td>
        <td>На час навчання за денною формою: ${app.needs_dormitory ? '☑ потребую &nbsp; ☐ не потребую' : '☐ потребую &nbsp; ☑ не потребую'}</td>
      </tr>
      <tr>
        <td>Контактний телефон</td>
        <td>${escapeHtml(p.phone || '—')}</td>
      </tr>
    </table>

    <div class="small-text" style="margin-top: 8px;">
      <p>Попереджений(а), що подання недостовірних персональних даних, даних про категорію учасника експериментального проекту, здобуту раніше освіту або непочаток навчання без поважних причин протягом 10 календарних днів від дати їх початку є підставою для скасування наказу про моє зарахування на навчання на підготовчому відділенні.</p>
      <p>Попереджений(а) про зобов’язання подання військово-облікового документа у випадках, передбачених законодавством та Правилами прийому закладу освіти. У разі неподання військово-облікового документа надаю згоду на передавання до Міністерства оборони України персональних даних.</p>
      <p>З Положенням про підготовче відділення, освітньою програмою підготовчого відділення, Правилами прийому та умовами надання державного гранта на навчання ознайомлений(а).</p>
      <p>Ознайомлений(а), що обробка персональних даних (у тому числі в ЄДЕБО та через Портал «Дія» для формування сертифіката на державний грант) здійснюється відповідно до законодавства про захист персональних даних.</p>
    </div>

    <table class="sign-table">
      <tr>
        <td style="width: 45%;">Дата формування заяви: <b>${escapeHtml(createdDateStr)}</b></td>
        <td style="width: 15%;"></td>
        <td style="width: 40%; text-align: center;">
          _________________________
          <span class="hint">(підпис вступника / КЕП)</span>
        </td>
      </tr>
    </table>

    <div class="notes">
      <strong>Примітки:</strong>
      <ol>
        <li>Ця форма адаптована для подання заяви на набуття статусу слухача підготовчого відділення «Відкритий шлях до вищої освіти» відповідно до Постанови КМУ від 10.12.2025 № 1628 (зі змінами від 20.05.2026 № 635).</li>
        <li>Формат бланка — А4 (210 × 297 мм). Сформовано в ІАС «Підготовче відділення — Відкритий шлях до вищої освіти» (ДТЕУ).</li>
      </ol>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Заява № ${app.id} (Форма № Н-1.01.1.1)`,
      html,
      `Заява_Н-1.01.1.1_${app.id}_${p.last_name || 'вступник'}`
    );
  }

  /**
   * Генерація «Журналу реєстрації вступників» (Форма № Н-2.01, Наказ МОН № 775 від 21.06.2023 р.)
   * Альбомна орієнтація A4 landscape.
   */
  function generateRegistrationJournal(targetApps) {
    if (!targetApps || targetApps.length === 0) {
      alert('Немає заяв для формування журналу реєстрації.');
      return;
    }

    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));
    const uniquePlans = [...new Set(targetApps.map(a => spMap.get(a.study_plan_id)).filter(Boolean))];
    const uniqueForms = [...new Set(targetApps.map(a => a.study_form).filter(Boolean))];

    const rowsHtml = targetApps.map(app => {
      const p = pMap.get(app.person_id) || {};
      const priv = getPrivilegeDoc(app.person_id, app.category_code);
      const genderShort = String(p.gender || '').toLowerCase().startsWith('чол')
        ? 'чол.'
        : String(p.gender || '').toLowerCase().startsWith('жін') ? 'жін.' : '—';
      const eduDoc = [p.edu_doc_type, p.edu_doc_number].filter(Boolean).join(', ') || '—';
      const catAndFund = `Кат. ${app.category_code || '—'} / ${app.funding_source || '—'}`;
      const subjAndBase = `${app.elective_subject || '—'}${app.elective_subject === 'Іноземна мова' && app.elective_lang_detail ? ` (${app.elective_lang_detail})` : ''}`
        + (priv ? `; підстава: ${priv.confirm_doc_name || ''} ${priv.confirm_doc_number || ''}`.trim() : '');
      const rejectReason = app.status === 'Відмова' ? (app.reject_reason || 'Відмовлено приймальною комісією') : '—';
      const signOrOrder = app.status === 'До наказу' && app.order_number
        ? `Наказ № ${app.order_number} від ${formatDateUA(app.order_date)}`
        : '';

      return `
        <tr>
          <td style="text-align:center;">${escapeHtml(app.id)}</td>
          <td style="text-align:center;">${escapeHtml(formatDateUA(app.created_at))}</td>
          <td>${escapeHtml(personName(p))}</td>
          <td style="text-align:center;">${escapeHtml(genderShort)}</td>
          <td style="text-align:center;">${escapeHtml(formatDateUA(p.birth_date))}</td>
          <td>${escapeHtml(eduDoc)}</td>
          <td>${escapeHtml(catAndFund)}</td>
          <td>${escapeHtml(subjAndBase)}</td>
          <td>${escapeHtml(rejectReason)}</td>
          <td>${escapeHtml(signOrOrder)}</td>
        </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Журнал реєстрації вступників (Форма № Н-2.01)</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: "Times New Roman", Times, serif; font-size: 9.5pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 297mm; margin: 0 auto; padding: 12mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .approval { text-align: right; font-size: 8.5pt; margin-bottom: 8px; line-height: 1.2; }
    .title { text-align: center; font-weight: bold; font-size: 13pt; margin: 8px 0 4px; text-transform: uppercase; }
    .meta { margin: 6px 0 10px; font-size: 10pt; line-height: 1.35; }
    table { width: 100%; border-collapse: collapse; font-size: 8.5pt; }
    th, td { border: 1px solid #000; padding: 3px 4px; vertical-align: top; }
    th { background: #f2f2f2; text-align: center; font-weight: bold; }
    .notes { margin-top: 10px; font-size: 8.5pt; line-height: 1.25; }
    .notes ol { margin: 3px 0 0 18px; padding: 0; }
    .signs { display: flex; justify-content: space-between; margin-top: 22px; font-size: 10pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="approval">
      ЗАТВЕРДЖЕНО<br>
      Наказ Міністерства освіти і науки України<br>
      21 червня 2023 року № 775<br>
      <b>Форма № Н-2.01</b>
    </div>
    <div class="title">Журнал реєстрації вступників</div>
    <div class="meta">
      <div><b>Заклад освіти:</b> Державний торговельно-економічний університет</div>
      <div><b>Підрозділ:</b> Підготовче відділення «Відкритий шлях до вищої освіти» (рівень: 0 курс)</div>
      <div><b>Форма здобуття освіти:</b> ${escapeHtml(uniqueForms.join(', ') || 'Денна / Дистанційна')} &nbsp;&nbsp;|&nbsp;&nbsp; <b>Освітня програма:</b> ${escapeHtml(uniquePlans.join(', ') || 'Усі програми')}</div>
      <div><b>Кількість записів у журналі:</b> ${targetApps.length} &nbsp;&nbsp;|&nbsp;&nbsp; <b>Дата формування:</b> ${escapeHtml(formatDateUA(new Date().toISOString()))}</div>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:5%;">Номер заяви</th>
          <th style="width:7%;">Дата прийому документів</th>
          <th style="width:16%;">Прізвище, власне ім’я, по батькові</th>
          <th style="width:5%;">Стать</th>
          <th style="width:7%;">Дата народження</th>
          <th style="width:14%;">Реквізити документа про освіту</th>
          <th style="width:14%;">Категорія пільги (1–9) та джерело фінансування</th>
          <th style="width:13%;">Обраний 4-й предмет та підстава</th>
          <th style="width:9%;">Причини відмови</th>
          <th style="width:10%;">Підпис про одержання док. / відмітка про наказ</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="notes">
      <b>Примітки:</b>
      <ol>
        <li>Журнал реєстрації вступників ведеться відповідно до Наказу МОН України від 21.06.2023 № 775 (адаптовано під Постанову КМУ № 1628).</li>
        <li>Кожній зареєстрованій заяві присвоюється унікальний номер в ІАС «Підготовче відділення».</li>
        <li>У графі 7 відображається код категорії учасника (1–9) та джерело фінансування згідно зі стандартом ЄДЕБО.</li>
        <li>У графі 8 зазначається 4-й предмет на вибір (з уточненням іноземної мови) та реквізити підтвердного документа пільги.</li>
        <li>Для заяв у статусі «До наказу» у графі 10 зазначаються номер і дата наказу про зарахування.</li>
      </ol>
    </div>
    <div class="signs">
      <div>Голова приймальної комісії ______________________ / ________________ /</div>
      <div>Відповідальний секретар ______________________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      'Журнал реєстрації вступників (Форма № Н-2.01)',
      html,
      `Журнал_реєстрації_Н-2.01_${formatDateUA(new Date().toISOString())}`
    );
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));

    const pool = apps.filter(a => {
      if (hideInactive && a.status === 'Відмова') return false;
      if (route === 'contracts' && !a.funding_source?.includes('фізичних')) return false;
      return true;
    });

    const steps = APP_STATUSES.map((label, i) => ({
      label,
      count: i === 0 ? pool.length : pool.filter(a => a.status === label).length
    }));

    const rows = pool.filter(a => activeStep === 0 || a.status === APP_STATUSES[activeStep]);

    const setStatus = async (selected, status) => {
      for (const a of selected) await updateRow('applications', a.id, { status });
      await loadData();
      draw();
    };

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => { activeStep = i; draw(); });

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'originals_submitted', label: 'ОД', render: r => statusBadge(r.originals_submitted === true) },
        { key: 'skz', label: 'СКЗ', render: r => statusBadge(hasStudentCard(r)) },
        { key: 'person_id', label: 'ПІБ вступника', render: r => {
          const p = pMap.get(r.person_id);
          return `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(p))}</button>`;
        }},
        { key: 'category_code', label: 'Кат.' },
        { key: 'study_plan_id', label: 'Освітня програма', render: r => escapeHtml(spMap.get(r.study_plan_id) || '—') },
        { key: 'study_form', label: 'Форма' },
        { key: 'funding_source', label: 'Фінанс.' },
        { key: 'enrollment_wave', label: 'Хвиля' },
        { key: 'status', label: 'Статус', render: r =>
          `${statusBadge(r.status !== 'Відмова')}${escapeHtml(r.status)}` }
      ],
      rows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Створити заяву', onClick: () => openApplicationModal() },
        { label: 'Редагувати заяву', min: 1, max: 1, onClick: ([r]) => openApplicationModal(r) },
        { label: 'Перевести у «Допущено»', min: 1, onClick: sel => setStatus(sel, 'Допущено') },
        { label: 'Перевести у «Рекомендовано»', min: 1, onClick: sel => setStatus(sel, 'Рекомендовано') },
        { label: 'Подано оригінали документів', min: 1, onClick: sel => openOriginalsSubmittedModal(sel) },
        { label: 'Анулювати останній статус', min: 1, max: 1, onClick: ([r]) => openRollbackStatusModal(r) },
        { label: 'Відмова', min: 1, onClick: sel => setStatus(sel, 'Відмова') },
        { label: 'Згенерувати електронну заяву вступника', min: 1, max: 1, onClick: ([r]) => generateApplicationPrintForm(r) },
        { label: 'Сформувати журнал реєстрації вступників (Форма № Н-2.01)', min: 0, onClick: sel => generateRegistrationJournal(sel.length ? sel : rows) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });
  }

  await loadData();
  draw();
}

/**
 * Повноцінний модуль «Контракти та оплата» (#contracts)
 * із 6-етапним життєвим циклом договору, контролем оплат та грантів (Постанова КМУ № 1628).
 */
export async function renderContractsModule(workspace) {
  const pageTitle = 'Контракти та оплата';
  let apps = [];
  let persons = [];
  let privs = [];
  let studyPlans = [];
  let activeStep = 0;
  let hideInactive = true;

  async function loadData() {
    const [aRes, pRes, prRes, spRes] = await Promise.all([
      supabase.from('applications').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('privileged_categories').select('*'),
      supabase.from('study_plans').select('*').order('plan_name')
    ]);
    if (aRes.error) throw aRes.error;
    apps = aRes.data || [];
    persons = pRes.data || [];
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

  function getStudyPlan(app) {
    return studyPlans.find(sp => Number(sp.id) === Number(app.study_plan_id)) || null;
  }

  function getDefaultMonthlyRate(app) {
    const sp = getStudyPlan(app);
    return Number(app.contract_monthly_rate || sp?.monthly_cost || 3000);
  }

  function getDurationMonths(app) {
    const sp = getStudyPlan(app);
    return Number(sp?.duration_months || 6);
  }

  function getTotalAmount(app) {
    if (app.contract_total_amount) return Number(app.contract_total_amount);
    return getDefaultMonthlyRate(app) * getDurationMonths(app);
  }

  function getPaymentMethodLabel(app) {
    if (app.payment_method === 'diia_grant') return 'Сертифікат на грант («Дія»)';
    if (app.payer_type === 'legal') return 'Кошти замовника (юрособи)';
    if (app.payment_method || app.contract_number) return 'Власні кошти';
    return '—';
  }

  /** 1. Сформувати / Редагувати договір про навчання */
  function openContractFormModal(app) {
    const p = persons.find(x => Number(x.id) === Number(app.person_id)) || {};
    const sp = getStudyPlan(app);
    const inOrder = app.status === 'До наказу';
    const duration = getDurationMonths(app);
    const defaultMonthly = getDefaultMonthlyRate(app);
    const defaultTotal = app.contract_total_amount ? Number(app.contract_total_amount) : defaultMonthly * duration;
    const defaultNumber = app.contract_number || `ПВ-2026/${String(app.id).padStart(4, '0')}`;
    const defaultDate = app.contract_date || new Date().toISOString().slice(0, 10);
    const payerType = app.payer_type || 'self';

    const modal = openModal({
      title: `Договір про навчання — Заява ID: ${app.id} (${personName(p)})`,
      primaryBtnText: inOrder ? 'ЗАКРИТИ' : 'ЗБЕРЕГТИ ДОГОВІР',
      wide: true,
      bodyHtml: `
        ${inOrder ? '<div class="warn-note">Заява вже включена до наказу № ' + escapeHtml(app.order_number || '') + '. Зміна фінансової суми та умов заблокована.</div>' : ''}
        <div class="card-section">
          <div class="card-section-title">1. Реквізити та вартість договору</div>
          <div class="card-section-body form-grid-3">
            <label class="field">Номер договору *<input name="contract_number" value="${escapeHtml(defaultNumber)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Дата укладення *<input type="date" name="contract_date" value="${escapeHtml(defaultDate)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Тривалість (міс.)<input value="${escapeHtml(duration)}" disabled></label>
            <label class="field">Місячна ставка (грн) *<input type="number" step="0.01" name="contract_monthly_rate" value="${escapeHtml(defaultMonthly)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Загальна вартість (грн) *<input type="number" step="0.01" name="contract_total_amount" value="${escapeHtml(defaultTotal)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Освітня програма<input value="${escapeHtml(sp?.plan_name || '—')}" disabled></label>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">2. Замовник (платник)</div>
          <div class="card-section-body">
            <label class="field">Тип замовника *
              <select name="payer_type" ${inOrder ? 'disabled' : ''}>
                <option value="self" ${payerType === 'self' ? 'selected' : ''}>Сам вступник (дані з картки ФО)</option>
                <option value="parent" ${payerType === 'parent' ? 'selected' : ''}>Законний представник (один із батьків)</option>
                <option value="legal" ${payerType === 'legal' ? 'selected' : ''}>Юридична особа (підприємство / фонд)</option>
              </select>
            </label>
            <div id="payer-self-info" class="info-note" style="display:${payerType === 'self' ? 'block' : 'none'};">
              <b>ПІБ:</b> ${escapeHtml(personName(p))} &nbsp;|&nbsp; <b>РНОКПП:</b> ${escapeHtml(p.rnokpp || 'Відмова')} &nbsp;|&nbsp; <b>Паспорт:</b> ${escapeHtml(p.id_doc_series || '')} ${escapeHtml(p.id_doc_number || '—')} &nbsp;|&nbsp; <b>Тел.:</b> ${escapeHtml(p.phone || '—')}
            </div>
            <div id="payer-extra-fields" style="display:${payerType === 'self' ? 'none' : 'block'};">
              <div class="form-grid">
                <label class="field"><span id="lbl-payer-name">${payerType === 'legal' ? 'Найменування юридичної особи' : 'ПІБ законного представника'} *</span>
                  <input name="payer_name" value="${escapeHtml(app.payer_name || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field"><span id="lbl-payer-rnokpp">${payerType === 'legal' ? 'Код ЄДРПОУ' : 'РНОКПП'} *</span>
                  <input name="payer_rnokpp" value="${escapeHtml(app.payer_rnokpp || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-passport" style="display:${payerType === 'parent' ? 'block' : 'none'};">Паспортні дані (серія, №, ким і коли виданий)
                  <input name="payer_passport" value="${escapeHtml(app.payer_passport || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field">Телефон *
                  <input name="payer_phone" value="${escapeHtml(app.payer_phone || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-address">Місце проживання / місцезнаходження
                  <input name="payer_address" value="${escapeHtml(app.payer_address || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-iban" style="display:${payerType === 'legal' ? 'block' : 'none'};">IBAN
                  <input name="payer_iban" value="${escapeHtml(app.payer_iban || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-bank" style="display:${payerType === 'legal' ? 'block' : 'none'};">Банк
                  <input name="payer_bank" value="${escapeHtml(app.payer_bank || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
              </div>
            </div>
          </div>
        </div>
        <p class="error" id="contract-form-error"></p>
      `,
      async onPrimaryClick(m) {
        if (inOrder) return true;
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#contract-form-error');
        const contract_number = val('contract_number');
        const contract_date = val('contract_date');
        const contract_monthly_rate = Number(val('contract_monthly_rate'));
        const contract_total_amount = Number(val('contract_total_amount'));
        const payer_type = val('payer_type');

        if (!contract_number || !contract_date || !contract_monthly_rate || !contract_total_amount) {
          errEl.textContent = 'Заповніть номер, дату, місячну ставку та загальну вартість договору.';
          return false;
        }
        if (payer_type !== 'self' && (!val('payer_name') || !val('payer_rnokpp'))) {
          errEl.textContent = 'Заповніть найменування / ПІБ та РНОКПП / ЄДРПОУ замовника.';
          return false;
        }

        const nextStatus = app.financial_clearance
          ? app.contract_status
          : 'Договір укладено (очікує оплату / грант)';

        await updateRow('applications', app.id, {
          contract_number,
          contract_date,
          contract_monthly_rate,
          contract_total_amount,
          payer_type,
          payer_name: payer_type === 'self' ? personName(p) : val('payer_name'),
          payer_rnokpp: payer_type === 'self' ? (p.rnokpp || 'Відмова') : val('payer_rnokpp'),
          payer_passport: payer_type === 'parent' ? val('payer_passport') : null,
          payer_address: val('payer_address') || null,
          payer_phone: payer_type === 'self' ? (p.phone || null) : val('payer_phone'),
          payer_iban: payer_type === 'legal' ? val('payer_iban') : null,
          payer_bank: payer_type === 'legal' ? val('payer_bank') : null,
          contract_status: nextStatus,
          contract_terminated: false
        });
        await logAudit('contracts', 'SAVE_CONTRACT', app.id, `Збережено договір № ${contract_number} від ${contract_date} (${formatMoney(contract_total_amount)} грн, платник: ${payer_type})`);
        await loadData();
        draw();
      }
    });

    if (!inOrder) {
      const rateInp = modal.querySelector('[name="contract_monthly_rate"]');
      const totalInp = modal.querySelector('[name="contract_total_amount"]');
      rateInp.addEventListener('input', () => {
        const r = Number(rateInp.value) || 0;
        totalInp.value = (r * duration).toFixed(2);
      });

      const payerSel = modal.querySelector('[name="payer_type"]');
      payerSel.addEventListener('change', () => {
        const t = payerSel.value;
        modal.querySelector('#payer-self-info').style.display = t === 'self' ? 'block' : 'none';
        modal.querySelector('#payer-extra-fields').style.display = t === 'self' ? 'none' : 'block';
        modal.querySelector('#wrap-payer-passport').style.display = t === 'parent' ? 'block' : 'none';
        modal.querySelector('#wrap-payer-iban').style.display = t === 'legal' ? 'block' : 'none';
        modal.querySelector('#wrap-payer-bank').style.display = t === 'legal' ? 'block' : 'none';
        modal.querySelector('#lbl-payer-name').textContent = t === 'legal' ? 'Найменування юридичної особи *' : 'ПІБ законного представника *';
        modal.querySelector('#lbl-payer-rnokpp').textContent = t === 'legal' ? 'Код ЄДРПОУ *' : 'РНОКПП *';
      });
    }
  }

  /** 2. Зареєструвати оплату (квитанцію) */
  function openRegisterPaymentModal(app) {
    if (!app.contract_number || app.contract_terminated) {
      alert('Спершу необхідно сформувати діючий договір про навчання.');
      return;
    }
    const total = getTotalAmount(app);
    const defaultDate = app.receipt_date || new Date().toISOString().slice(0, 10);

    openModal({
      title: `Реєстрація оплати — Договір № ${app.contract_number}`,
      primaryBtnText: 'ПІДТВЕРДИТИ ОПЛАТУ',
      bodyHtml: `
        <div class="info-note">Загальна вартість за договором: <b>${formatMoney(total)} грн</b></div>
        <label class="field">Дата платежу *<input type="date" name="receipt_date" value="${escapeHtml(defaultDate)}"></label>
        <label class="field">Номер платіжного доручення / квитанції *<input name="receipt_number" value="${escapeHtml(app.receipt_number || '')}" placeholder="Напр.: 0.0.1234567890.1"></label>
        <label class="field">Сума оплати (грн) *<input type="number" step="0.01" name="paid_amount" value="${escapeHtml(app.paid_amount || total)}"></label>
        <label class="field">Графік оплати
          <select name="payment_schedule">
            <option value="100% одноразово" ${app.payment_schedule === '100% одноразово' ? 'selected' : ''}>100% одноразово</option>
            <option value="Помісячно" ${app.payment_schedule === 'Помісячно' ? 'selected' : ''}>Помісячно</option>
          </select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const receipt_date = m.querySelector('[name="receipt_date"]').value;
        const receipt_number = m.querySelector('[name="receipt_number"]').value.trim();
        const paid_amount = Number(m.querySelector('[name="paid_amount"]').value);
        const payment_schedule = m.querySelector('[name="payment_schedule"]').value;
        const errEl = m.querySelector('.error');

        if (!receipt_date || !receipt_number || !paid_amount || paid_amount <= 0) {
          errEl.textContent = 'Вкажіть дату платежу, номер квитанції та коректну суму оплати.';
          return false;
        }

        await updateRow('applications', app.id, {
          receipt_date,
          receipt_number,
          paid_amount,
          payment_schedule,
          payment_method: app.payer_type === 'legal' ? 'legal_transfer' : 'own_funds',
          financial_clearance: true,
          contract_status: 'Оплачено (допущено до наказу)'
        });
        await logAudit('contracts', 'REGISTER_PAYMENT', app.id, `Зареєстровано оплату за договором № ${app.contract_number}: ${formatMoney(paid_amount)} грн, квитанція № ${receipt_number}`);
        await loadData();
        draw();
      }
    });
  }

  /** 3. Прив’язати сертифікат на державний грант (Кат. 1–4) */
  function openBindDiiaGrantModal(app) {
    if (!app.contract_number || app.contract_terminated) {
      alert('Спершу необхідно сформувати діючий договір про навчання.');
      return;
    }

    if (app.study_form !== 'Денна') {
      alert('Відповідно до п. 24 Постанови КМУ № 1628 державний грант на навчання надається виключно за денною формою підготовки!');
      return;
    }

    const catCode = Number(app.category_code);
    if (catCode < 1 || catCode > 4 || !hasConfirmedGrantPrivilege(app.person_id, catCode)) {
      alert('Блокування: державний грант надається виключно особам категорій 1–4 із підтвердженою пільгою (is_confirmed = true) відповідно до пп. 1–4 п. 4 Постанови КМУ № 1628.');
      return;
    }

    const duration = getDurationMonths(app);
    const monthlyFee = getDefaultMonthlyRate(app);
    const monthlyGrant = Math.min(3000, monthlyFee);
    const totalGrant = monthlyGrant * duration;
    const totalCost = getTotalAmount(app);
    const diffTotal = Math.max(0, totalCost - totalGrant);

    openModal({
      title: `Прив'язка сертифіката на державний грант («Дія») — № ${app.contract_number}`,
      primaryBtnText: 'ПІДТВЕРДИТИ ГРАНТ',
      bodyHtml: `
        <div class="info-note">
          Категорія <b>${catCode}</b> підтверджена в картці ФО, форма навчання — <b>Денна</b>.<br>
          Кошти державного гранту перераховуються МОН напряму на рахунок ДТЕУ (до 3 000 грн/міс.).
        </div>
        <table class="kv-table" style="margin-bottom:10px;">
          <tr><th>Вартість за договором (${duration} міс.)</th><td>${formatMoney(totalCost)} грн (${formatMoney(monthlyFee)} грн/міс.)</td></tr>
          <tr><th>Розрахунковий розмір гранту</th><td><b>${formatMoney(totalGrant)} грн</b> (${formatMoney(monthlyGrant)} грн/міс.)</td></tr>
          <tr><th>Залишок доплати замовником</th><td>${diffTotal > 0 ? `<b style="color:#d32f2f;">${formatMoney(diffTotal)} грн</b>` : '<span class="badge-valid">0,00 грн (повне покриття грантом)</span>'}</td></tr>
        </table>
        <label class="field">Номер сертифіката з Порталу «Дія» *<input name="diia_cert_number" value="${escapeHtml(app.diia_cert_number || '')}" placeholder="DG-2026-XXXXXX"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const diia_cert_number = m.querySelector('[name="diia_cert_number"]').value.trim();
        if (!diia_cert_number) {
          m.querySelector('.error').textContent = 'Введіть номер сертифіката з Порталу «Дія».';
          return false;
        }

        await updateRow('applications', app.id, {
          diia_cert_number,
          grant_amount: totalGrant,
          payment_method: 'diia_grant',
          financial_clearance: true,
          contract_status: 'Покрито державним грантом (Кат. 1–4)'
        });
        await logAudit('contracts', 'BIND_DIIA_GRANT', app.id, `Прив'язано грантовий сертифікат «Дія» № ${diia_cert_number} на суму ${formatMoney(totalGrant)} грн`);
        await loadData();
        draw();
      }
    });
  }

  /** 4. Друк офіційного Договору про надання освітньої послуги (Постанова КМУ № 1628) */
  function printContractDocument(app) {
    if (!app.contract_number) {
      alert('Спершу сформуйте договір про навчання.');
      return;
    }
    const p = persons.find(x => Number(x.id) === Number(app.person_id)) || {};
    const sp = getStudyPlan(app);
    const duration = getDurationMonths(app);
    const monthlyRate = getDefaultMonthlyRate(app);
    const totalAmount = getTotalAmount(app);
    const isDay = String(app.study_form || '').toLowerCase().includes('ден');
    const isRemote = String(app.study_form || '').toLowerCase().includes('дистанц');
    const electiveStr = app.elective_subject === 'Іноземна мова' && app.elective_lang_detail
      ? `${app.elective_subject} (${app.elective_lang_detail})`
      : (app.elective_subject || '—');
    const hasThirdParty = app.payer_type && app.payer_type !== 'self';
    const contractDateFormatted = formatDateUA(app.contract_date || new Date().toISOString());

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Договір № ${escapeHtml(app.contract_number)}</title>
  <style>
    @page { size: A4; margin: 15mm 15mm 18mm 20mm; }
    body { font-family: "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.3; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 15mm 15mm 18mm 20mm; box-sizing: border-box; position: relative; }
    @media print { .page { width: auto; min-height: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .top-right { text-align: right; font-size: 9.5pt; margin-bottom: 10px; line-height: 1.25; }
    .title { text-align: center; font-weight: bold; font-size: 12pt; margin: 10px 0 6px 0; }
    .date-city { display: flex; justify-content: space-between; margin-bottom: 12px; }
    p { margin: 4px 0; text-align: justify; text-indent: 10mm; }
    p.no-indent { text-indent: 0; }
    .section-title { text-align: center; font-weight: bold; font-size: 11pt; margin: 12px 0 6px 0; text-indent: 0; }
    .val { font-weight: bold; text-decoration: underline; }
    .hint { display: block; text-align: center; font-size: 8.5pt; color: #222; margin-top: 1px; margin-bottom: 4px; text-indent: 0; }
    .hint-inline { font-size: 8.5pt; color: #222; }
    table.requisites { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 10pt; }
    table.requisites td { vertical-align: top; padding: 4px 6px; width: 50%; border: 1px solid #000; }
    table.signs { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 10.5pt; }
    table.signs td { vertical-align: top; padding: 6px 10px 0 0; width: 50%; }
    .notes { font-size: 8.5pt; margin-top: 14px; border-top: 1px solid #000; padding-top: 5px; line-height: 1.25; }
    .notes p { text-indent: 0; margin: 2px 0; }
  </style>
</head>
<body>
  <div class="page">
    <div class="top-right">
      Форма адаптована відповідно до Постанови КМУ<br>
      від 10.12.2025 № 1628 (у редакції Постанови КМУ від 20.05.2026 № 635)<br>
      Додаток до Правил прийому / Положення про підготовче відділення
    </div>

    <div class="title">
      ДОГОВІР № <span class="val">${escapeHtml(app.contract_number)}</span><br>
      про підготовку слухача підготовчого відділення<br>
      «Відкритий шлях до вищої освіти» у закладі вищої освіти
    </div>

    <div class="date-city">
      <div><b>м. Київ</b></div>
      <div><b>${escapeHtml(contractDateFormatted)}</b></div>
    </div>

    <p class="no-indent">
      <span class="val">Державний торговельно-економічний університет</span>,
      неприбутковий заклад державної форми власності
      в особі <span class="val">ректора Мазаракі Анатолія Антоновича</span>,
      що діє на підставі <span class="val">Статуту</span>
      (далі — <strong>Заклад</strong>), з однієї сторони,
    </p>

    <p class="no-indent">
      та вступник <span class="val">${escapeHtml(personName(p))}</span>
      (далі — <strong>Вступник</strong>)
      ${hasThirdParty ? `та замовник / законний представник <span class="val">${escapeHtml(app.payer_name || '—')}</span>` : ''}
      з іншої сторони (разом — <strong>Сторони</strong>), уклали цей договір про нижченаведене.
    </p>

    <div class="section-title">1. Загальні питання</div>
    <p>1.1. Предметом договору є надання освітньої послуги з підготовки Вступника на підготовчому відділенні «Відкритий шлях до вищої освіти» Закладу відповідно до Порядку реалізації експериментального проекту підготовки слухачів підготовчого відділення «Відкритий шлях до вищої освіти» у закладах вищої освіти, затвердженого постановою Кабінету Міністрів України від 10 грудня 2025 р. № 1628 (із змінами, внесеними постановою Кабінету Міністрів України від 20 травня 2026 р. № 635) (далі — Порядок).</p>
    <p>1.2. Заклад бере на себе зобов’язання:</p>
    <p>1.2.1. Зарахувати Вступника слухачем підготовчого відділення після розгляду приймальною комісією поданої заяви, перевірки відповідності вимогам участі в експериментальному проекті та виконання умов укладення цього договору.</p>
    <p>1.2.2. Здійснити підготовку Вступника за ${isDay ? '☑' : '☐'} денною / ${isRemote ? '☑' : '☐'} дистанційною формою підготовки за освітньою програмою <span class="val">${escapeHtml(sp?.plan_name || '—')}</span>, тривалістю <span class="val">${escapeHtml(duration)}</span> місяців, з обсягом кожного обов’язкового навчального предмета не менше ніж 90 годин безпосередньої участі слухачів в освітньому процесі та навчальним предметом на вибір: <span class="val">${escapeHtml(electiveStr)}</span>.</p>
    <p>1.3. Після зарахування до Закладу на підставі наказу керівника Вступник набуває статусу слухача підготовчого відділення (далі — <strong>Слухач</strong>).</p>
    <p>1.4. Слухачі підготовчого відділення, які повністю виконали навчальний план та успішно склали випускні екзамени, отримують <strong>свідоцтво про навчання на підготовчому відділенні в електронній формі</strong>.</p>
    <p>1.5. Випускники підготовчого відділення в рік отримання свідоцтва у разі вступу на навчання для здобуття вищої освіти до Закладу на спеціальності, яким надається особлива підтримка, отримують <strong>15 додаткових балів</strong> до конкурсного бала за особливі успіхи у навчанні.</p>

    <div class="section-title">2. Обов’язки та права сторін</div>
    <p>2.1. Заклад зобов’язаний здійснювати підготовку Слухача на рівні вимог освітньої програми, забезпечити поселення Слухачів денної форми у гуртожиток (за потреби) та своєчасно вносити дані до ЄДЕБО.</p>
    <p>2.2. Заклад має право:</p>
    <p>2.2.3. Не допустити Слухача до занять або випускних екзаменів у разі наявності заборгованості з оплати за навчання.</p>
    <p>2.2.4. Розірвати цей договір в односторонньому порядку та відрахувати Слухача у разі непочатку навчання без поважних причин протягом <strong>10 календарних днів</strong> від дати його початку або за наявності заборгованості з оплати освітньої послуги.</p>
    <p>2.3. Слухач зобов’язаний дотримуватися вимог законодавства, правил внутрішнього розпорядку, Кодексу академічної доброчесності та своєчасно складати випускні екзамени.</p>
    <p>2.4. Слухач категорій 1–4 на денній формі за кошти фізичних осіб має право на отримання державного гранта на навчання (через Портал «Дія»), компенсації проживання у гуртожитку та споживчої допомоги відповідно до Порядку.</p>

    <div class="section-title">3. Фінансування навчання та порядок оплати</div>
    <p>3.1. Фінансування навчання на підготовчому відділенні здійснюється:<br>
      ☐ за рахунок коштів державного бюджету;<br>
      ☑ за рахунок коштів фізичних та/або юридичних осіб (у тому числі з можливістю покриття за рахунок державного гранта «Відкритий шлях до вищої освіти»).</p>
    <p>3.2. Вартість навчання за один місяць становить <span class="val">${escapeHtml(formatMoney(monthlyRate))}</span> грн. Загальна вартість навчання за весь період (<span class="val">${escapeHtml(duration)}</span> міс.) становить <span class="val">${escapeHtml(formatMoney(totalAmount))}</span> грн.</p>
    <p>3.3. У разі надання Слухачеві державного гранта на навчання відповідно до пунктів 24–27 Порядку його розмір визначається як добуток тривалості навчання (у місяцях) та вартості одного місяця навчання, але не більше <strong>3 000 (трьох тисяч) гривень на місяць</strong>. ${app.diia_cert_number ? `Прив’язаний сертифікат «Дія»: <b>${escapeHtml(app.diia_cert_number)}</b> (сума гранту: ${escapeHtml(formatMoney(app.grant_amount || 0))} грн).` : ''}</p>
    <p>3.4. Оплата різниці між фактичною вартістю навчання та розміром державного гранта (або повної вартості у разі неотримання гранта) здійснюється на рахунок Закладу.</p>
    <p>3.5. Призначення платежу має містити ПІБ Слухача, номер договору та формулювання: <b>«За навчання на підготовчому відділенні “Відкритий шлях до вищої освіти”»</b>.</p>

    <div class="section-title">4. Відповідальність сторін</div>
    <p>4.1. У разі невиконання чи неналежного виконання зобов’язань за цим договором Сторони несуть відповідальність відповідно до законодавства України.</p>
    <p>4.2. У разі відрахування Слухача, який отримував державний грант на навчання, його надання припиняється, а залишок невикористаних коштів гранта повертається Закладом до державного бюджету.</p>

    <div class="section-title">5. Строк дії договору, порядок внесення змін та інші умови</div>
    <p>5.1. Договір набирає чинності з моменту його підписання Сторонами (або акцептування з накладенням КЕП) і діє до повного виконання зобов’язань.</p>
    <p>5.2. Договір складений українською мовою у двох примірниках, що мають однакову юридичну силу.</p>
    <p>5.3. Сторони надають згоду на обробку персональних даних (зокрема в ЄДЕБО, МОН та через Портал «Дія») відповідно до Закону України «Про захист персональних даних».</p>

    <div class="section-title">6. Реквізити та підписи сторін</div>
    <table class="requisites">
      <tr>
        <td>
          <strong>6.1. Заклад:</strong><br>
          Державний торговельно-економічний університет<br>
          Місцезнаходження: 02156, м. Київ, вул. Кіото, 19<br>
          Код ЄДРПОУ: 44470624<br>
          Ректор: Мазаракі Анатолій Антонович
        </td>
        <td>
          <strong>6.2. Вступник (Слухач):</strong><br>
          ПІБ: ${escapeHtml(personName(p))}<br>
          Паспорт: ${escapeHtml(p.id_doc_type || 'Паспорт')} ${escapeHtml(p.id_doc_series || '')} ${escapeHtml(p.id_doc_number || '—')}<br>
          РНОКПП: ${escapeHtml(p.rnokpp_refusal ? 'відмова' : (p.rnokpp || '—'))}<br>
          Тел.: ${escapeHtml(p.phone || '—')}
          ${hasThirdParty ? `<br><br><strong>6.3. ${app.payer_type === 'legal' ? 'Замовник (юрособа)' : 'Законний представник'}:</strong><br>
          ${escapeHtml(app.payer_name || '—')}<br>
          ${app.payer_type === 'legal' ? 'ЄДРПОУ' : 'РНОКПП'}: ${escapeHtml(app.payer_rnokpp || '—')}<br>
          ${app.payer_type === 'legal' ? `IBAN: ${escapeHtml(app.payer_iban || '—')}<br>Банк: ${escapeHtml(app.payer_bank || '—')}` : `Паспорт: ${escapeHtml(app.payer_passport || '—')}`}<br>
          Тел.: ${escapeHtml(app.payer_phone || '—')}` : ''}
        </td>
      </tr>
    </table>

    <table class="signs">
      <tr>
        <td><strong>Заклад</strong><br><br>______________ / А. А. Мазаракі /<br><span class="hint-inline">М.П.</span></td>
        <td><strong>Вступник (Слухач)</strong><br><br>______________ / ${escapeHtml(personName(p))} /
          ${hasThirdParty ? `<br><br><strong>Замовник / Представник</strong><br><br>______________ / ${escapeHtml(app.payer_name || '')} /` : ''}
        </td>
      </tr>
    </table>
    <div class="notes">
      <p>* Сформовано в ІАС «Підготовче відділення — Відкритий шлях до вищої освіти» (ДТЕУ).</p>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Договір № ${app.contract_number}`,
      html,
      `Договір_${app.contract_number}_${p.last_name || 'вступник'}`
    );
  }

  /** 5. Масовий фінансовий допуск до наказу */
  function openBatchClearanceModal(selected) {
    const withContract = selected.filter(a => Boolean(a.contract_number) && !a.contract_terminated);
    if (withContract.length === 0) {
      alert('Серед обраних заяв немає записів з укладеним діючим договором.');
      return;
    }

    openModal({
      title: `Масовий фінансовий допуск до наказу (${withContract.length} договорів)`,
      primaryBtnText: 'ДОПУСТИТИ ДО НАКАЗУ',
      bodyHtml: `
        <div class="info-note">Буде підтверджено надходження коштів за зведеною банківською випискою для <b>${withContract.length}</b> договорів.</div>
        <label class="field">Номер зведеної банківської виписки *<input name="statement_number" placeholder="Виписка № 45/БВ"></label>
        <label class="field">Дата виписки *<input type="date" name="statement_date" value="${new Date().toISOString().slice(0, 10)}"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const statement_number = m.querySelector('[name="statement_number"]').value.trim();
        const statement_date = m.querySelector('[name="statement_date"]').value;
        if (!statement_number || !statement_date) {
          m.querySelector('.error').textContent = 'Вкажіть номер та дату зведеної банківської виписки.';
          return false;
        }

        for (const a of withContract) {
          await updateRow('applications', a.id, {
            financial_clearance: true,
            receipt_number: a.receipt_number || statement_number,
            receipt_date: a.receipt_date || statement_date,
            paid_amount: a.paid_amount || getTotalAmount(a),
            contract_status: 'Оплачено (допущено до наказу)'
          });
          await logAudit('contracts', 'BATCH_FINANCIAL_CLEARANCE', a.id, `Масовий допуск за випискою № ${statement_number} від ${statement_date}`);
        }
        await loadData();
        draw();
      }
    });
  }

  /** 6. Розірвати / Анулювати договір */
  function openTerminateContractModal(app) {
    if (app.status === 'До наказу') {
      alert('Розірвання договору заблоковано: заява вже включена до наказу № ' + (app.order_number || '') + '. Спершу вилучіть заяву з наказу.');
      return;
    }
    if (app.contract_terminated) {
      alert('Цей договір уже розірвано / анульовано.');
      return;
    }

    openModal({
      title: `Розірвати / Анулювати договір — № ${app.contract_number || app.id}`,
      primaryBtnText: 'РОЗІРВАТИ ДОГОВІР',
      bodyHtml: `
        <div class="warn-note">Увага! Договір буде переведено у недіючий статус, а фінансовий допуск до наказу — скасовано.</div>
        <label class="field">Підстава розірвання *
          <select name="reason_preset">
            <option value="За згодою сторін">За згодою сторін</option>
            <option value="Несплата за навчання">Несплата за навчання</option>
            <option value="Відмова вступника">Відмова вступника</option>
            <option value="Інше">Інше</option>
          </select>
        </label>
        <label class="field">Уточнення (за потреби)<input name="reason_note" placeholder="Номер заяви про розірвання тощо"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const preset = m.querySelector('[name="reason_preset"]').value;
        const note = m.querySelector('[name="reason_note"]').value.trim();
        const contract_terminated_reason = note ? `${preset} (${note})` : preset;

        await updateRow('applications', app.id, {
          contract_terminated: true,
          financial_clearance: false,
          contract_terminated_reason,
          contract_status: 'Договір розірвано / Анульовано'
        });
        await logAudit('contracts', 'TERMINATE_CONTRACT', app.id, `Розірвано договір № ${app.contract_number || app.id}. Підстава: ${contract_terminated_reason}`);
        await loadData();
        draw();
      }
    });
  }

  function matchStep(a, stepIndex) {
    if (stepIndex === 0) return !a.contract_terminated;
    if (stepIndex === 1) return !a.contract_number && !a.contract_terminated;
    if (stepIndex === 2) return Boolean(a.contract_number) && !a.financial_clearance && !a.contract_terminated;
    if (stepIndex === 3) return a.payment_method === 'diia_grant' && a.financial_clearance === true && !a.contract_terminated;
    if (stepIndex === 4) return a.financial_clearance === true && !a.contract_terminated;
    if (stepIndex === 5) return a.contract_terminated === true;
    return true;
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));

    const pool = apps.filter(a => {
      if (hideInactive && a.status === 'Відмова') return false;
      if (route === 'contracts' && !a.funding_source?.includes('фізичних')) return false;
      return true;
    });

    const steps = APP_STATUSES.map((label, i) => ({
      label,
      count: i === 0 ? pool.length : pool.filter(a => a.status === label).length
    }));

    const rows = pool.filter(a => activeStep === 0 || a.status === APP_STATUSES[activeStep]);

    const setStatus = async (selected, status) => {
      for (const a of selected) await updateRow('applications', a.id, { status });
      await loadData();
      draw();
    };

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => { activeStep = i; draw(); });

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'originals_submitted', label: 'ОД', render: r => statusBadge(r.originals_submitted === true) },
        { key: 'skz', label: 'СКЗ', render: r => statusBadge(hasStudentCard(r)) },
        { key: 'person_id', label: 'ПІБ вступника', render: r => {
          const p = pMap.get(r.person_id);
          return `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(p))}</button>`;
        }},
        { key: 'category_code', label: 'Кат.' },
        { key: 'study_plan_id', label: 'Освітня програма', render: r => escapeHtml(spMap.get(r.study_plan_id) || '—') },
        { key: 'study_form', label: 'Форма' },
        { key: 'funding_source', label: 'Фінанс.' },
        { key: 'enrollment_wave', label: 'Хвиля' },
        { key: 'status', label: 'Статус', render: r =>
          `${statusBadge(r.status !== 'Відмова')}${escapeHtml(r.status)}` }
      ],
      rows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Створити заяву', onClick: () => openApplicationModal() },
        { label: 'Редагувати заяву', min: 1, max: 1, onClick: ([r]) => openApplicationModal(r) },
        { label: 'Перевести у «Допущено»', min: 1, onClick: sel => setStatus(sel, 'Допущено') },
        { label: 'Перевести у «Рекомендовано»', min: 1, onClick: sel => setStatus(sel, 'Рекомендовано') },
        { label: 'Подано оригінали документів', min: 1, onClick: sel => openOriginalsSubmittedModal(sel) },
        { label: 'Анулювати останній статус', min: 1, max: 1, onClick: ([r]) => openRollbackStatusModal(r) },
        { label: 'Відмова', min: 1, onClick: sel => setStatus(sel, 'Відмова') },
        { label: 'Згенерувати електронну заяву вступника', min: 1, max: 1, onClick: ([r]) => generateApplicationPrintForm(r) },
        { label: 'Сформувати журнал реєстрації вступників (Форма № Н-2.01)', min: 0, onClick: sel => generateRegistrationJournal(sel.length ? sel : rows) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });
  }

  await loadData();
  draw();
}

/**
 * Повноцінний модуль «Контракти та оплата» (#contracts)
 * із 6-етапним життєвим циклом договору, контролем оплат та грантів (Постанова КМУ № 1628).
 */
export async function renderContractsModule(workspace) {
  const pageTitle = 'Контракти та оплата';
  let apps = [];
  let persons = [];
  let privs = [];
  let studyPlans = [];
  let activeStep = 0;
  let hideInactive = true;

  async function loadData() {
    const [aRes, pRes, prRes, spRes] = await Promise.all([
      supabase.from('applications').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('privileged_categories').select('*'),
      supabase.from('study_plans').select('*').order('plan_name')
    ]);
    if (aRes.error) throw aRes.error;
    apps = aRes.data || [];
    persons = pRes.data || [];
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

  function getStudyPlan(app) {
    return studyPlans.find(sp => Number(sp.id) === Number(app.study_plan_id)) || null;
  }

  function getDefaultMonthlyRate(app) {
    const sp = getStudyPlan(app);
    return Number(app.contract_monthly_rate || sp?.monthly_cost || 3000);
  }

  function getDurationMonths(app) {
    const sp = getStudyPlan(app);
    return Number(sp?.duration_months || 6);
  }

  function getTotalAmount(app) {
    if (app.contract_total_amount) return Number(app.contract_total_amount);
    return getDefaultMonthlyRate(app) * getDurationMonths(app);
  }

  function getPaymentMethodLabel(app) {
    if (app.payment_method === 'diia_grant') return 'Сертифікат на грант («Дія»)';
    if (app.payer_type === 'legal') return 'Кошти замовника (юрособи)';
    if (app.payment_method || app.contract_number) return 'Власні кошти';
    return '—';
  }

  /** 1. Сформувати / Редагувати договір про навчання */
  function openContractFormModal(app) {
    const p = persons.find(x => Number(x.id) === Number(app.person_id)) || {};
    const sp = getStudyPlan(app);
    const inOrder = app.status === 'До наказу';
    const duration = getDurationMonths(app);
    const defaultMonthly = getDefaultMonthlyRate(app);
    const defaultTotal = app.contract_total_amount ? Number(app.contract_total_amount) : defaultMonthly * duration;
    const defaultNumber = app.contract_number || `ПВ-2026/${String(app.id).padStart(4, '0')}`;
    const defaultDate = app.contract_date || new Date().toISOString().slice(0, 10);
    const payerType = app.payer_type || 'self';

    const modal = openModal({
      title: `Договір про навчання — Заява ID: ${app.id} (${personName(p)})`,
      primaryBtnText: inOrder ? 'ЗАКРИТИ' : 'ЗБЕРЕГТИ ДОГОВІР',
      wide: true,
      bodyHtml: `
        ${inOrder ? '<div class="warn-note">Заява вже включена до наказу № ' + escapeHtml(app.order_number || '') + '. Зміна фінансової суми та умов заблокована.</div>' : ''}
        <div class="card-section">
          <div class="card-section-title">1. Реквізити та вартість договору</div>
          <div class="card-section-body form-grid-3">
            <label class="field">Номер договору *<input name="contract_number" value="${escapeHtml(defaultNumber)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Дата укладення *<input type="date" name="contract_date" value="${escapeHtml(defaultDate)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Тривалість (міс.)<input value="${escapeHtml(duration)}" disabled></label>
            <label class="field">Місячна ставка (грн) *<input type="number" step="0.01" name="contract_monthly_rate" value="${escapeHtml(defaultMonthly)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Загальна вартість (грн) *<input type="number" step="0.01" name="contract_total_amount" value="${escapeHtml(defaultTotal)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Освітня програма<input value="${escapeHtml(sp?.plan_name || '—')}" disabled></label>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">2. Замовник (платник)</div>
          <div class="card-section-body">
            <label class="field">Тип замовника *
              <select name="payer_type" ${inOrder ? 'disabled' : ''}>
                <option value="self" ${payerType === 'self' ? 'selected' : ''}>Сам вступник (дані з картки ФО)</option>
                <option value="parent" ${payerType === 'parent' ? 'selected' : ''}>Законний представник (один із батьків)</option>
                <option value="legal" ${payerType === 'legal' ? 'selected' : ''}>Юридична особа (підприємство / фонд)</option>
              </select>
            </label>
            <div id="payer-self-info" class="info-note" style="display:${payerType === 'self' ? 'block' : 'none'};">
              <b>ПІБ:</b> ${escapeHtml(personName(p))} &nbsp;|&nbsp; <b>РНОКПП:</b> ${escapeHtml(p.rnokpp || 'Відмова')} &nbsp;|&nbsp; <b>Паспорт:</b> ${escapeHtml(p.id_doc_series || '')} ${escapeHtml(p.id_doc_number || '—')} &nbsp;|&nbsp; <b>Тел.:</b> ${escapeHtml(p.phone || '—')}
            </div>
            <div id="payer-extra-fields" style="display:${payerType === 'self' ? 'none' : 'block'};">
              <div class="form-grid">
                <label class="field"><span id="lbl-payer-name">${payerType === 'legal' ? 'Найменування юридичної особи' : 'ПІБ законного представника'} *</span>
                  <input name="payer_name" value="${escapeHtml(app.payer_name || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field"><span id="lbl-payer-rnokpp">${payerType === 'legal' ? 'Код ЄДРПОУ' : 'РНОКПП'} *</span>
                  <input name="payer_rnokpp" value="${escapeHtml(app.payer_rnokpp || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-passport" style="display:${payerType === 'parent' ? 'block' : 'none'};">Паспортні дані (серія, №, ким і коли виданий)
                  <input name="payer_passport" value="${escapeHtml(app.payer_passport || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field">Телефон *
                  <input name="payer_phone" value="${escapeHtml(app.payer_phone || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-address">Місце проживання / місцезнаходження
                  <input name="payer_address" value="${escapeHtml(app.payer_address || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-iban" style="display:${payerType === 'legal' ? 'block' : 'none'};">IBAN
                  <input name="payer_iban" value="${escapeHtml(app.payer_iban || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-bank" style="display:${payerType === 'legal' ? 'block' : 'none'};">Банк
                  <input name="payer_bank" value="${escapeHtml(app.payer_bank || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
              </div>
            </div>
          </div>
        </div>
        <p class="error" id="contract-form-error"></p>
      `,
      async onPrimaryClick(m) {
        if (inOrder) return true;
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#contract-form-error');
        const contract_number = val('contract_number');
        const contract_date = val('contract_date');
        const contract_monthly_rate = Number(val('contract_monthly_rate'));
        const contract_total_amount = Number(val('contract_total_amount'));
        const payer_type = val('payer_type');

        if (!contract_number || !contract_date || !contract_monthly_rate || !contract_total_amount) {
          errEl.textContent = 'Заповніть номер, дату, місячну ставку та загальну вартість договору.';
          return false;
        }
        if (payer_type !== 'self' && (!val('payer_name') || !val('payer_rnokpp'))) {
          errEl.textContent = 'Заповніть найменування / ПІБ та РНОКПП / ЄДРПОУ замовника.';
          return false;
        }

        const nextStatus = app.financial_clearance
          ? app.contract_status
          : 'Договір укладено (очікує оплату / грант)';

        await updateRow('applications', app.id, {
          contract_number,
          contract_date,
          contract_monthly_rate,
          contract_total_amount,
          payer_type,
          payer_name: payer_type === 'self' ? personName(p) : val('payer_name'),
          payer_rnokpp: payer_type === 'self' ? (p.rnokpp || 'Відмова') : val('payer_rnokpp'),
          payer_passport: payer_type === 'parent' ? val('payer_passport') : null,
          payer_address: val('payer_address') || null,
          payer_phone: payer_type === 'self' ? (p.phone || null) : val('payer_phone'),
          payer_iban: payer_type === 'legal' ? val('payer_iban') : null,
          payer_bank: payer_type === 'legal' ? val('payer_bank') : null,
          contract_status: nextStatus,
          contract_terminated: false
        });
        await logAudit('contracts', 'SAVE_CONTRACT', app.id, `Збережено договір № ${contract_number} від ${contract_date} (${formatMoney(contract_total_amount)} грн, платник: ${payer_type})`);
        await loadData();
        draw();
      }
    });

    if (!inOrder) {
      const rateInp = modal.querySelector('[name="contract_monthly_rate"]');
      const totalInp = modal.querySelector('[name="contract_total_amount"]');
      rateInp.addEventListener('input', () => {
        const r = Number(rateInp.value) || 0;
        totalInp.value = (r * duration).toFixed(2);
      });

      const payerSel = modal.querySelector('[name="payer_type"]');
      payerSel.addEventListener('change', () => {
        const t = payerSel.value;
        modal.querySelector('#payer-self-info').style.display = t === 'self' ? 'block' : 'none';
        modal.querySelector('#payer-extra-fields').style.display = t === 'self' ? 'none' : 'block';
        modal.querySelector('#wrap-payer-passport').style.display = t === 'parent' ? 'block' : 'none';
        modal.querySelector('#wrap-payer-iban').style.display = t === 'legal' ? 'block' : 'none';
        modal.querySelector('#wrap-payer-bank').style.display = t === 'legal' ? 'block' : 'none';
        modal.querySelector('#lbl-payer-name').textContent = t === 'legal' ? 'Найменування юридичної особи *' : 'ПІБ законного представника *';
        modal.querySelector('#lbl-payer-rnokpp').textContent = t === 'legal' ? 'Код ЄДРПОУ *' : 'РНОКПП *';
      });
    }
  }

  /** 2. Зареєструвати оплату (квитанцію) */
  function openRegisterPaymentModal(app) {
    if (!app.contract_number || app.contract_terminated) {
      alert('Спершу необхідно сформувати діючий договір про навчання.');
      return;
    }
    const total = getTotalAmount(app);
    const defaultDate = app.receipt_date || new Date().toISOString().slice(0, 10);

    openModal({
      title: `Реєстрація оплати — Договір № ${app.contract_number}`,
      primaryBtnText: 'ПІДТВЕРДИТИ ОПЛАТУ',
      bodyHtml: `
        <div class="info-note">Загальна вартість за договором: <b>${formatMoney(total)} грн</b></div>
        <label class="field">Дата платежу *<input type="date" name="receipt_date" value="${escapeHtml(defaultDate)}"></label>
        <label class="field">Номер платіжного доручення / квитанції *<input name="receipt_number" value="${escapeHtml(app.receipt_number || '')}" placeholder="Напр.: 0.0.1234567890.1"></label>
        <label class="field">Сума оплати (грн) *<input type="number" step="0.01" name="paid_amount" value="${escapeHtml(app.paid_amount || total)}"></label>
        <label class="field">Графік оплати
          <select name="payment_schedule">
            <option value="100% одноразово" ${app.payment_schedule === '100% одноразово' ? 'selected' : ''}>100% одноразово</option>
            <option value="Помісячно" ${app.payment_schedule === 'Помісячно' ? 'selected' : ''}>Помісячно</option>
          </select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const receipt_date = m.querySelector('[name="receipt_date"]').value;
        const receipt_number = m.querySelector('[name="receipt_number"]').value.trim();
        const paid_amount = Number(m.querySelector('[name="paid_amount"]').value);
        const payment_schedule = m.querySelector('[name="payment_schedule"]').value;
        const errEl = m.querySelector('.error');

        if (!receipt_date || !receipt_number || !paid_amount || paid_amount <= 0) {
          errEl.textContent = 'Вкажіть дату платежу, номер квитанції та коректну суму оплати.';
          return false;
        }

        await updateRow('applications', app.id, {
          receipt_date,
          receipt_number,
          paid_amount,
          payment_schedule,
          payment_method: app.payer_type === 'legal' ? 'legal_transfer' : 'own_funds',
          financial_clearance: true,
          contract_status: 'Оплачено (допущено до наказу)'
        });
        await logAudit('contracts', 'REGISTER_PAYMENT', app.id, `Зареєстровано оплату за договором № ${app.contract_number}: ${formatMoney(paid_amount)} грн, квитанція № ${receipt_number}`);
        await loadData();
        draw();
      }
    });
  }

  /** 3. Прив’язати сертифікат на державний грант (Кат. 1–4) */
  function openBindDiiaGrantModal(app) {
    if (!app.contract_number || app.contract_terminated) {
      alert('Спершу необхідно сформувати діючий договір про навчання.');
      return;
    }

    if (app.study_form !== 'Денна') {
      alert('Відповідно до п. 24 Постанови КМУ № 1628 державний грант на навчання надається виключно за денною формою підготовки!');
      return;
    }

    const catCode = Number(app.category_code);
    if (catCode < 1 || catCode > 4 || !hasConfirmedGrantPrivilege(app.person_id, catCode)) {
      alert('Блокування: державний грант надається виключно особам категорій 1–4 із підтвердженою пільгою (is_confirmed = true) відповідно до пп. 1–4 п. 4 Постанови КМУ № 1628.');
      return;
    }

    const duration = getDurationMonths(app);
    const monthlyFee = getDefaultMonthlyRate(app);
    const monthlyGrant = Math.min(3000, monthlyFee);
    const totalGrant = monthlyGrant * duration;
    const totalCost = getTotalAmount(app);
    const diffTotal = Math.max(0, totalCost - totalGrant);

    openModal({
      title: `Прив'язка сертифіката на державний грант («Дія») — № ${app.contract_number}`,
      primaryBtnText: 'ПІДТВЕРДИТИ ГРАНТ',
      bodyHtml: `
        <div class="info-note">
          Категорія <b>${catCode}</b> підтверджена в картці ФО, форма навчання — <b>Денна</b>.<br>
          Кошти державного гранту перераховуються МОН напряму на рахунок ДТЕУ (до 3 000 грн/міс.).
        </div>
        <table class="kv-table" style="margin-bottom:10px;">
          <tr><th>Вартість за договором (${duration} міс.)</th><td>${formatMoney(totalCost)} грн (${formatMoney(monthlyFee)} грн/міс.)</td></tr>
          <tr><th>Розрахунковий розмір гранту</th><td><b>${formatMoney(totalGrant)} грн</b> (${formatMoney(monthlyGrant)} грн/міс.)</td></tr>
          <tr><th>Залишок доплати замовником</th><td>${diffTotal > 0 ? `<b style="color:#d32f2f;">${formatMoney(diffTotal)} грн</b>` : '<span class="badge-valid">0,00 грн (повне покриття грантом)</span>'}</td></tr>
        </table>
        <label class="field">Номер сертифіката з Порталу «Дія» *<input name="diia_cert_number" value="${escapeHtml(app.diia_cert_number || '')}" placeholder="DG-2026-XXXXXX"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const diia_cert_number = m.querySelector('[name="diia_cert_number"]').value.trim();
        if (!diia_cert_number) {
          m.querySelector('.error').textContent = 'Введіть номер сертифіката з Порталу «Дія».';
          return false;
        }

        await updateRow('applications', app.id, {
          diia_cert_number,
          grant_amount: totalGrant,
          payment_method: 'diia_grant',
          financial_clearance: true,
          contract_status: 'Покрито державним грантом (Кат. 1–4)'
        });
        await logAudit('contracts', 'BIND_DIIA_GRANT', app.id, `Прив'язано грантовий сертифікат «Дія» № ${diia_cert_number} на суму ${formatMoney(totalGrant)} грн`);
        await loadData();
        draw();
      }
    });
  }

  /** 4. Друк офіційного Договору про надання освітньої послуги (Постанова КМУ № 1628) */
  function printContractDocument(app) {
    if (!app.contract_number) {
      alert('Спершу сформуйте договір про навчання.');
      return;
    }
    const p = persons.find(x => Number(x.id) === Number(app.person_id)) || {};
    const sp = getStudyPlan(app);
    const duration = getDurationMonths(app);
    const monthlyRate = getDefaultMonthlyRate(app);
    const totalAmount = getTotalAmount(app);
    const isDay = String(app.study_form || '').toLowerCase().includes('ден');
    const isRemote = String(app.study_form || '').toLowerCase().includes('дистанц');
    const electiveStr = app.elective_subject === 'Іноземна мова' && app.elective_lang_detail
      ? `${app.elective_subject} (${app.elective_lang_detail})`
      : (app.elective_subject || '—');
    const hasThirdParty = app.payer_type && app.payer_type !== 'self';
    const contractDateFormatted = formatDateUA(app.contract_date || new Date().toISOString());

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Договір № ${escapeHtml(app.contract_number)}</title>
  <style>
    @page { size: A4; margin: 15mm 15mm 18mm 20mm; }
    body { font-family: "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.3; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 15mm 15mm 18mm 20mm; box-sizing: border-box; position: relative; }
    @media print { .page { width: auto; min-height: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .top-right { text-align: right; font-size: 9.5pt; margin-bottom: 10px; line-height: 1.25; }
    .title { text-align: center; font-weight: bold; font-size: 12pt; margin: 10px 0 6px 0; }
    .date-city { display: flex; justify-content: space-between; margin-bottom: 12px; }
    p { margin: 4px 0; text-align: justify; text-indent: 10mm; }
    p.no-indent { text-indent: 0; }
    .section-title { text-align: center; font-weight: bold; font-size: 11pt; margin: 12px 0 6px 0; text-indent: 0; }
    .val { font-weight: bold; text-decoration: underline; }
    .hint { display: block; text-align: center; font-size: 8.5pt; color: #222; margin-top: 1px; margin-bottom: 4px; text-indent: 0; }
    .hint-inline { font-size: 8.5pt; color: #222; }
    table.requisites { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 10pt; }
    table.requisites td { vertical-align: top; padding: 4px 6px; width: 50%; border: 1px solid #000; }
    table.signs { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 10.5pt; }
    table.signs td { vertical-align: top; padding: 6px 10px 0 0; width: 50%; }
    .notes { font-size: 8.5pt; margin-top: 14px; border-top: 1px solid #000; padding-top: 5px; line-height: 1.25; }
    .notes p { text-indent: 0; margin: 2px 0; }
  </style>
</head>
<body>
  <div class="page">
    <div class="top-right">
      Форма адаптована відповідно до Постанови КМУ<br>
      від 10.12.2025 № 1628 (у редакції Постанови КМУ від 20.05.2026 № 635)<br>
      Додаток до Правил прийому / Положення про підготовче відділення
    </div>

    <div class="title">
      ДОГОВІР № <span class="val">${escapeHtml(app.contract_number)}</span><br>
      про підготовку слухача підготовчого відділення<br>
      «Відкритий шлях до вищої освіти» у закладі вищої освіти
    </div>

    <div class="date-city">
      <div><b>м. Київ</b></div>
      <div><b>${escapeHtml(contractDateFormatted)}</b></div>
    </div>

    <p class="no-indent">
      <span class="val">Державний торговельно-економічний університет</span>,
      неприбутковий заклад державної форми власності
      в особі <span class="val">ректора Мазаракі Анатолія Антоновича</span>,
      що діє на підставі <span class="val">Статуту</span>
      (далі — <strong>Заклад</strong>), з однієї сторони,
    </p>

    <p class="no-indent">
      та вступник <span class="val">${escapeHtml(personName(p))}</span>
      (далі — <strong>Вступник</strong>)
      ${hasThirdParty ? `та замовник / законний представник <span class="val">${escapeHtml(app.payer_name || '—')}</span>` : ''}
      з іншої сторони (разом — <strong>Сторони</strong>), уклали цей договір про нижченаведене.
    </p>

    <div class="section-title">1. Загальні питання</div>
    <p>1.1. Предметом договору є надання освітньої послуги з підготовки Вступника на підготовчому відділенні «Відкритий шлях до вищої освіти» Закладу відповідно до Порядку реалізації експериментального проекту підготовки слухачів підготовчого відділення «Відкритий шлях до вищої освіти» у закладах вищої освіти, затвердженого постановою Кабінету Міністрів України від 10 грудня 2025 р. № 1628 (із змінами, внесеними постановою Кабінету Міністрів України від 20 травня 2026 р. № 635) (далі — Порядок).</p>
    <p>1.2. Заклад бере на себе зобов’язання:</p>
    <p>1.2.1. Зарахувати Вступника слухачем підготовчого відділення після розгляду приймальною комісією поданої заяви, перевірки відповідності вимогам участі в експериментальному проекті та виконання умов укладення цього договору.</p>
    <p>1.2.2. Здійснити підготовку Вступника за ${isDay ? '☑' : '☐'} денною / ${isRemote ? '☑' : '☐'} дистанційною формою підготовки за освітньою програмою <span class="val">${escapeHtml(sp?.plan_name || '—')}</span>, тривалістю <span class="val">${escapeHtml(duration)}</span> місяців, з обсягом кожного обов’язкового навчального предмета не менше ніж 90 годин безпосередньої участі слухачів в освітньому процесі та навчальним предметом на вибір: <span class="val">${escapeHtml(electiveStr)}</span>.</p>
    <p>1.3. Після зарахування до Закладу на підставі наказу керівника Вступник набуває статусу слухача підготовчого відділення (далі — <strong>Слухач</strong>).</p>
    <p>1.4. Слухачі підготовчого відділення, які повністю виконали навчальний план та успішно склали випускні екзамени, отримують <strong>свідоцтво про навчання на підготовчому відділенні в електронній формі</strong>.</p>
    <p>1.5. Випускники підготовчого відділення в рік отримання свідоцтва у разі вступу на навчання для здобуття вищої освіти до Закладу на спеціальності, яким надається особлива підтримка, отримують <strong>15 додаткових балів</strong> до конкурсного бала за особливі успіхи у навчанні.</p>

    <div class="section-title">2. Обов’язки та права сторін</div>
    <p>2.1. Заклад зобов’язаний здійснювати підготовку Слухача на рівні вимог освітньої програми, забезпечити поселення Слухачів денної форми у гуртожиток (за потреби) та своєчасно вносити дані до ЄДЕБО.</p>
    <p>2.2. Заклад має право:</p>
    <p>2.2.3. Не допустити Слухача до занять або випускних екзаменів у разі наявності заборгованості з оплати за навчання.</p>
    <p>2.2.4. Розірвати цей договір в односторонньому порядку та відрахувати Слухача у разі непочатку навчання без поважних причин протягом <strong>10 календарних днів</strong> від дати його початку або за наявності заборгованості з оплати освітньої послуги.</p>
    <p>2.3. Слухач зобов’язаний дотримуватися вимог законодавства, правил внутрішнього розпорядку, Кодексу академічної доброчесності та своєчасно складати випускні екзамени.</p>
    <p>2.4. Слухач категорій 1–4 на денній формі за кошти фізичних осіб має право на отримання державного гранта на навчання (через Портал «Дія»), компенсації проживання у гуртожитку та споживчої допомоги відповідно до Порядку.</p>

    <div class="section-title">3. Фінансування навчання та порядок оплати</div>
    <p>3.1. Фінансування навчання на підготовчому відділенні здійснюється:<br>
      ☐ за рахунок коштів державного бюджету;<br>
      ☑ за рахунок коштів фізичних та/або юридичних осіб (у тому числі з можливістю покриття за рахунок державного гранта «Відкритий шлях до вищої освіти»).</p>
    <p>3.2. Вартість навчання за один місяць становить <span class="val">${escapeHtml(formatMoney(monthlyRate))}</span> грн. Загальна вартість навчання за весь період (<span class="val">${escapeHtml(duration)}</span> міс.) становить <span class="val">${escapeHtml(formatMoney(totalAmount))}</span> грн.</p>
    <p>3.3. У разі надання Слухачеві державного гранта на навчання відповідно до пунктів 24–27 Порядку його розмір визначається як добуток тривалості навчання (у місяцях) та вартості одного місяця навчання, але не більше <strong>3 000 (трьох тисяч) гривень на місяць</strong>. ${app.diia_cert_number ? `Прив’язаний сертифікат «Дія»: <b>${escapeHtml(app.diia_cert_number)}</b> (сума гранту: ${escapeHtml(formatMoney(app.grant_amount || 0))} грн).` : ''}</p>
    <p>3.4. Оплата різниці між фактичною вартістю навчання та розміром державного гранта (або повної вартості у разі неотримання гранта) здійснюється на рахунок Закладу.</p>
    <p>3.5. Призначення платежу має містити ПІБ Слухача, номер договору та формулювання: <b>«За навчання на підготовчому відділенні “Відкритий шлях до вищої освіти”»</b>.</p>

    <div class="section-title">4. Відповідальність сторін</div>
    <p>4.1. У разі невиконання чи неналежного виконання зобов’язань за цим договором Сторони несуть відповідальність відповідно до законодавства України.</p>
    <p>4.2. У разі відрахування Слухача, який отримував державний грант на навчання, його надання припиняється, а залишок невикористаних коштів гранта повертається Закладом до державного бюджету.</p>

    <div class="section-title">5. Строк дії договору, порядок внесення змін та інші умови</div>
    <p>5.1. Договір набирає чинності з моменту його підписання Сторонами (або акцептування з накладенням КЕП) і діє до повного виконання зобов’язань.</p>
    <p>5.2. Договір складений українською мовою у двох примірниках, що мають однакову юридичну силу.</p>
    <p>5.3. Сторони надають згоду на обробку персональних даних (зокрема в ЄДЕБО, МОН та через Портал «Дія») відповідно до Закону України «Про захист персональних даних».</p>

    <div class="section-title">6. Реквізити та підписи сторін</div>
    <table class="requisites">
      <tr>
        <td>
          <strong>6.1. Заклад:</strong><br>
          Державний торговельно-економічний університет<br>
          Місцезнаходження: 02156, м. Київ, вул. Кіото, 19<br>
          Код ЄДРПОУ: 44470624<br>
          Ректор: Мазаракі Анатолій Антонович
        </td>
        <td>
          <strong>6.2. Вступник (Слухач):</strong><br>
          ПІБ: ${escapeHtml(personName(p))}<br>
          Паспорт: ${escapeHtml(p.id_doc_type || 'Паспорт')} ${escapeHtml(p.id_doc_series || '')} ${escapeHtml(p.id_doc_number || '—')}<br>
          РНОКПП: ${escapeHtml(p.rnokpp_refusal ? 'відмова' : (p.rnokpp || '—'))}<br>
          Тел.: ${escapeHtml(p.phone || '—')}
          ${hasThirdParty ? `<br><br><strong>6.3. ${app.payer_type === 'legal' ? 'Замовник (юрособа)' : 'Законний представник'}:</strong><br>
          ${escapeHtml(app.payer_name || '—')}<br>
          ${app.payer_type === 'legal' ? 'ЄДРПОУ' : 'РНОКПП'}: ${escapeHtml(app.payer_rnokpp || '—')}<br>
          ${app.payer_type === 'legal' ? `IBAN: ${escapeHtml(app.payer_iban || '—')}<br>Банк: ${escapeHtml(app.payer_bank || '—')}` : `Паспорт: ${escapeHtml(app.payer_passport || '—')}`}<br>
          Тел.: ${escapeHtml(app.payer_phone || '—')}` : ''}
        </td>
      </tr>
    </table>

    <table class="signs">
      <tr>
        <td><strong>Заклад</strong><br><br>______________ / А. А. Мазаракі /<br><span class="hint-inline">М.П.</span></td>
        <td><strong>Вступник (Слухач)</strong><br><br>______________ / ${escapeHtml(personName(p))} /
          ${hasThirdParty ? `<br><br><strong>Замовник / Представник</strong><br><br>______________ / ${escapeHtml(app.payer_name || '')} /` : ''}
        </td>
      </tr>
    </table>
    <div class="notes">
      <p>* Сформовано в ІАС «Підготовче відділення — Відкритий шлях до вищої освіти» (ДТЕУ).</p>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Договір № ${app.contract_number}`,
      html,
      `Договір_${app.contract_number}_${p.last_name || 'вступник'}`
    );
  }

  /** 5. Масовий фінансовий допуск до наказу */
  function openBatchClearanceModal(selected) {
    const withContract = selected.filter(a => Boolean(a.contract_number) && !a.contract_terminated);
    if (withContract.length === 0) {
      alert('Серед обраних заяв немає записів з укладеним діючим договором.');
      return;
    }

    openModal({
      title: `Масовий фінансовий допуск до наказу (${withContract.length} договорів)`,
      primaryBtnText: 'ДОПУСТИТИ ДО НАКАЗУ',
      bodyHtml: `
        <div class="info-note">Буде підтверджено надходження коштів за зведеною банківською випискою для <b>${withContract.length}</b> договорів.</div>
        <label class="field">Номер зведеної банківської виписки *<input name="statement_number" placeholder="Виписка № 45/БВ"></label>
        <label class="field">Дата виписки *<input type="date" name="statement_date" value="${new Date().toISOString().slice(0, 10)}"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const statement_number = m.querySelector('[name="statement_number"]').value.trim();
        const statement_date = m.querySelector('[name="statement_date"]').value;
        if (!statement_number || !statement_date) {
          m.querySelector('.error').textContent = 'Вкажіть номер та дату зведеної банківської виписки.';
          return false;
        }

        for (const a of withContract) {
          await updateRow('applications', a.id, {
            financial_clearance: true,
            receipt_number: a.receipt_number || statement_number,
            receipt_date: a.receipt_date || statement_date,
            paid_amount: a.paid_amount || getTotalAmount(a),
            contract_status: 'Оплачено (допущено до наказу)'
          });
          await logAudit('contracts', 'BATCH_FINANCIAL_CLEARANCE', a.id, `Масовий допуск за випискою № ${statement_number} від ${statement_date}`);
        }
        await loadData();
        draw();
      }
    });
  }

  /** 6. Розірвати / Анулювати договір */
  function openTerminateContractModal(app) {
    if (app.status === 'До наказу') {
      alert('Розірвання договору заблоковано: заява вже включена до наказу № ' + (app.order_number || '') + '. Спершу вилучіть заяву з наказу.');
      return;
    }
    if (app.contract_terminated) {
      alert('Цей договір уже розірвано / анульовано.');
      return;
    }

    openModal({
      title: `Розірвати / Анулювати договір — № ${app.contract_number || app.id}`,
      primaryBtnText: 'РОЗІРВАТИ ДОГОВІР',
      bodyHtml: `
        <div class="warn-note">Увага! Договір буде переведено у недіючий статус, а фінансовий допуск до наказу — скасовано.</div>
        <label class="field">Підстава розірвання *
          <select name="reason_preset">
            <option value="За згодою сторін">За згодою сторін</option>
            <option value="Несплата за навчання">Несплата за навчання</option>
            <option value="Відмова вступника">Відмова вступника</option>
            <option value="Інше">Інше</option>
          </select>
        </label>
        <label class="field">Уточнення (за потреби)<input name="reason_note" placeholder="Номер заяви про розірвання тощо"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const preset = m.querySelector('[name="reason_preset"]').value;
        const note = m.querySelector('[name="reason_note"]').value.trim();
        const contract_terminated_reason = note ? `${preset} (${note})` : preset;

        await updateRow('applications', app.id, {
          contract_terminated: true,
          financial_clearance: false,
          contract_terminated_reason,
          contract_status: 'Договір розірвано / Анульовано'
        });
        await logAudit('contracts', 'TERMINATE_CONTRACT', app.id, `Розірвано договір № ${app.contract_number || app.id}. Підстава: ${contract_terminated_reason}`);
        await loadData();
        draw();
      }
    });
  }

  function matchStep(a, stepIndex) {
    if (stepIndex === 0) return !a.contract_terminated;
    if (stepIndex === 1) return !a.contract_number && !a.contract_terminated;
    if (stepIndex === 2) return Boolean(a.contract_number) && !a.financial_clearance && !a.contract_terminated;
    if (stepIndex === 3) return a.payment_method === 'diia_grant' && a.financial_clearance === true && !a.contract_terminated;
    if (stepIndex === 4) return a.financial_clearance === true && !a.contract_terminated;
    if (stepIndex === 5) return a.contract_terminated === true;
    return true;
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));

    const pool = apps.filter(a => {
      if (hideInactive && a.status === 'Відмова') return false;
      if (route === 'contracts' && !a.funding_source?.includes('фізичних')) return false;
      return true;
    });

    const steps = APP_STATUSES.map((label, i) => ({
      label,
      count: i === 0 ? pool.length : pool.filter(a => a.status === label).length
    }));

    const rows = pool.filter(a => activeStep === 0 || a.status === APP_STATUSES[activeStep]);

    const setStatus = async (selected, status) => {
      for (const a of selected) await updateRow('applications', a.id, { status });
      await loadData();
      draw();
    };

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => { activeStep = i; draw(); });

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'originals_submitted', label: 'ОД', render: r => statusBadge(r.originals_submitted === true) },
        { key: 'skz', label: 'СКЗ', render: r => statusBadge(hasStudentCard(r)) },
        { key: 'person_id', label: 'ПІБ вступника', render: r => {
          const p = pMap.get(r.person_id);
          return `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(p))}</button>`;
        }},
        { key: 'category_code', label: 'Кат.' },
        { key: 'study_plan_id', label: 'Освітня програма', render: r => escapeHtml(spMap.get(r.study_plan_id) || '—') },
        { key: 'study_form', label: 'Форма' },
        { key: 'funding_source', label: 'Фінанс.' },
        { key: 'enrollment_wave', label: 'Хвиля' },
        { key: 'status', label: 'Статус', render: r =>
          `${statusBadge(r.status !== 'Відмова')}${escapeHtml(r.status)}` }
      ],
      rows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Створити заяву', onClick: () => openApplicationModal() },
        { label: 'Редагувати заяву', min: 1, max: 1, onClick: ([r]) => openApplicationModal(r) },
        { label: 'Перевести у «Допущено»', min: 1, onClick: sel => setStatus(sel, 'Допущено') },
        { label: 'Перевести у «Рекомендовано»', min: 1, onClick: sel => setStatus(sel, 'Рекомендовано') },
        { label: 'Подано оригінали документів', min: 1, onClick: sel => openOriginalsSubmittedModal(sel) },
        { label: 'Анулювати останній статус', min: 1, max: 1, onClick: ([r]) => openRollbackStatusModal(r) },
        { label: 'Відмова', min: 1, onClick: sel => setStatus(sel, 'Відмова') },
        { label: 'Згенерувати електронну заяву вступника', min: 1, max: 1, onClick: ([r]) => generateApplicationPrintForm(r) },
        { label: 'Сформувати журнал реєстрації вступників (Форма № Н-2.01)', min: 0, onClick: sel => generateRegistrationJournal(sel.length ? sel : rows) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });
  }

  await loadData();
  draw();
}

/**
 * Повноцінний модуль «Контракти та оплата» (#contracts)
 * із 6-етапним життєвим циклом договору, контролем оплат та грантів (Постанова КМУ № 1628).
 */
export async function renderContractsModule(workspace) {
  const pageTitle = 'Контракти та оплата';
  let apps = [];
  let persons = [];
  let privs = [];
  let studyPlans = [];
  let activeStep = 0;
  let hideInactive = true;

  async function loadData() {
    const [aRes, pRes, prRes, spRes] = await Promise.all([
      supabase.from('applications').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('privileged_categories').select('*'),
      supabase.from('study_plans').select('*').order('plan_name')
    ]);
    if (aRes.error) throw aRes.error;
    apps = aRes.data || [];
    persons = pRes.data || [];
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

  function getStudyPlan(app) {
    return studyPlans.find(sp => Number(sp.id) === Number(app.study_plan_id)) || null;
  }

  function getDefaultMonthlyRate(app) {
    const sp = getStudyPlan(app);
    return Number(app.contract_monthly_rate || sp?.monthly_cost || 3000);
  }

  function getDurationMonths(app) {
    const sp = getStudyPlan(app);
    return Number(sp?.duration_months || 6);
  }

  function getTotalAmount(app) {
    if (app.contract_total_amount) return Number(app.contract_total_amount);
    return getDefaultMonthlyRate(app) * getDurationMonths(app);
  }

  function getPaymentMethodLabel(app) {
    if (app.payment_method === 'diia_grant') return 'Сертифікат на грант («Дія»)';
    if (app.payer_type === 'legal') return 'Кошти замовника (юрособи)';
    if (app.payment_method || app.contract_number) return 'Власні кошти';
    return '—';
  }

  /** 1. Сформувати / Редагувати договір про навчання */
  function openContractFormModal(app) {
    const p = persons.find(x => Number(x.id) === Number(app.person_id)) || {};
    const sp = getStudyPlan(app);
    const inOrder = app.status === 'До наказу';
    const duration = getDurationMonths(app);
    const defaultMonthly = getDefaultMonthlyRate(app);
    const defaultTotal = app.contract_total_amount ? Number(app.contract_total_amount) : defaultMonthly * duration;
    const defaultNumber = app.contract_number || `ПВ-2026/${String(app.id).padStart(4, '0')}`;
    const defaultDate = app.contract_date || new Date().toISOString().slice(0, 10);
    const payerType = app.payer_type || 'self';

    const modal = openModal({
      title: `Договір про навчання — Заява ID: ${app.id} (${personName(p)})`,
      primaryBtnText: inOrder ? 'ЗАКРИТИ' : 'ЗБЕРЕГТИ ДОГОВІР',
      wide: true,
      bodyHtml: `
        ${inOrder ? '<div class="warn-note">Заява вже включена до наказу № ' + escapeHtml(app.order_number || '') + '. Зміна фінансової суми та умов заблокована.</div>' : ''}
        <div class="card-section">
          <div class="card-section-title">1. Реквізити та вартість договору</div>
          <div class="card-section-body form-grid-3">
            <label class="field">Номер договору *<input name="contract_number" value="${escapeHtml(defaultNumber)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Дата укладення *<input type="date" name="contract_date" value="${escapeHtml(defaultDate)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Тривалість (міс.)<input value="${escapeHtml(duration)}" disabled></label>
            <label class="field">Місячна ставка (грн) *<input type="number" step="0.01" name="contract_monthly_rate" value="${escapeHtml(defaultMonthly)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Загальна вартість (грн) *<input type="number" step="0.01" name="contract_total_amount" value="${escapeHtml(defaultTotal)}" ${inOrder ? 'disabled' : ''}></label>
            <label class="field">Освітня програма<input value="${escapeHtml(sp?.plan_name || '—')}" disabled></label>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">2. Замовник (платник)</div>
          <div class="card-section-body">
            <label class="field">Тип замовника *
              <select name="payer_type" ${inOrder ? 'disabled' : ''}>
                <option value="self" ${payerType === 'self' ? 'selected' : ''}>Сам вступник (дані з картки ФО)</option>
                <option value="parent" ${payerType === 'parent' ? 'selected' : ''}>Законний представник (один із батьків)</option>
                <option value="legal" ${payerType === 'legal' ? 'selected' : ''}>Юридична особа (підприємство / фонд)</option>
              </select>
            </label>
            <div id="payer-self-info" class="info-note" style="display:${payerType === 'self' ? 'block' : 'none'};">
              <b>ПІБ:</b> ${escapeHtml(personName(p))} &nbsp;|&nbsp; <b>РНОКПП:</b> ${escapeHtml(p.rnokpp || 'Відмова')} &nbsp;|&nbsp; <b>Паспорт:</b> ${escapeHtml(p.id_doc_series || '')} ${escapeHtml(p.id_doc_number || '—')} &nbsp;|&nbsp; <b>Тел.:</b> ${escapeHtml(p.phone || '—')}
            </div>
            <div id="payer-extra-fields" style="display:${payerType === 'self' ? 'none' : 'block'};">
              <div class="form-grid">
                <label class="field"><span id="lbl-payer-name">${payerType === 'legal' ? 'Найменування юридичної особи' : 'ПІБ законного представника'} *</span>
                  <input name="payer_name" value="${escapeHtml(app.payer_name || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field"><span id="lbl-payer-rnokpp">${payerType === 'legal' ? 'Код ЄДРПОУ' : 'РНОКПП'} *</span>
                  <input name="payer_rnokpp" value="${escapeHtml(app.payer_rnokpp || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-passport" style="display:${payerType === 'parent' ? 'block' : 'none'};">Паспортні дані (серія, №, ким і коли виданий)
                  <input name="payer_passport" value="${escapeHtml(app.payer_passport || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field">Телефон *
                  <input name="payer_phone" value="${escapeHtml(app.payer_phone || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-address">Місце проживання / місцезнаходження
                  <input name="payer_address" value="${escapeHtml(app.payer_address || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-iban" style="display:${payerType === 'legal' ? 'block' : 'none'};">IBAN
                  <input name="payer_iban" value="${escapeHtml(app.payer_iban || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
                <label class="field" id="wrap-payer-bank" style="display:${payerType === 'legal' ? 'block' : 'none'};">Банк
                  <input name="payer_bank" value="${escapeHtml(app.payer_bank || '')}" ${inOrder ? 'disabled' : ''}>
                </label>
              </div>
            </div>
          </div>
        </div>
        <p class="error" id="contract-form-error"></p>
      `,
      async onPrimaryClick(m) {
        if (inOrder) return true;
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#contract-form-error');
        const contract_number = val('contract_number');
        const contract_date = val('contract_date');
        const contract_monthly_rate = Number(val('contract_monthly_rate'));
        const contract_total_amount = Number(val('contract_total_amount'));
        const payer_type = val('payer_type');

        if (!contract_number || !contract_date || !contract_monthly_rate || !contract_total_amount) {
          errEl.textContent = 'Заповніть номер, дату, місячну ставку та загальну вартість договору.';
          return false;
        }
        if (payer_type !== 'self' && (!val('payer_name') || !val('payer_rnokpp'))) {
          errEl.textContent = 'Заповніть найменування / ПІБ та РНОКПП / ЄДРПОУ замовника.';
          return false;
        }

        const nextStatus = app.financial_clearance
          ? app.contract_status
          : 'Договір укладено (очікує оплату / грант)';

        await updateRow('applications', app.id, {
          contract_number,
          contract_date,
          contract_monthly_rate,
          contract_total_amount,
          payer_type,
          payer_name: payer_type === 'self' ? personName(p) : val('payer_name'),
          payer_rnokpp: payer_type === 'self' ? (p.rnokpp || 'Відмова') : val('payer_rnokpp'),
          payer_passport: payer_type === 'parent' ? val('payer_passport') : null,
          payer_address: val('payer_address') || null,
          payer_phone: payer_type === 'self' ? (p.phone || null) : val('payer_phone'),
          payer_iban: payer_type === 'legal' ? val('payer_iban') : null,
          payer_bank: payer_type === 'legal' ? val('payer_bank') : null,
          contract_status: nextStatus,
          contract_terminated: false
        });
        await logAudit('contracts', 'SAVE_CONTRACT', app.id, `Збережено договір № ${contract_number} від ${contract_date} (${formatMoney(contract_total_amount)} грн, платник: ${payer_type})`);
        await loadData();
        draw();
      }
    });

    if (!inOrder) {
      const rateInp = modal.querySelector('[name="contract_monthly_rate"]');
      const totalInp = modal.querySelector('[name="contract_total_amount"]');
      rateInp.addEventListener('input', () => {
        const r = Number(rateInp.value) || 0;
        totalInp.value = (r * duration).toFixed(2);
      });

      const payerSel = modal.querySelector('[name="payer_type"]');
      payerSel.addEventListener('change', () => {
        const t = payerSel.value;
        modal.querySelector('#payer-self-info').style.display = t === 'self' ? 'block' : 'none';
        modal.querySelector('#payer-extra-fields').style.display = t === 'self' ? 'none' : 'block';
        modal.querySelector('#wrap-payer-passport').style.display = t === 'parent' ? 'block' : 'none';
        modal.querySelector('#wrap-payer-iban').style.display = t === 'legal' ? 'block' : 'none';
        modal.querySelector('#wrap-payer-bank').style.display = t === 'legal' ? 'block' : 'none';
        modal.querySelector('#lbl-payer-name').textContent = t === 'legal' ? 'Найменування юридичної особи *' : 'ПІБ законного представника *';
        modal.querySelector('#lbl-payer-rnokpp').textContent = t === 'legal' ? 'Код ЄДРПОУ *' : 'РНОКПП *';
      });
    }
  }

  /** 2. Зареєструвати оплату (квитанцію) */
  function openRegisterPaymentModal(app) {
    if (!app.contract_number || app.contract_terminated) {
      alert('Спершу необхідно сформувати діючий договір про навчання.');
      return;
    }
    const total = getTotalAmount(app);
    const defaultDate = app.receipt_date || new Date().toISOString().slice(0, 10);

    openModal({
      title: `Реєстрація оплати — Договір № ${app.contract_number}`,
      primaryBtnText: 'ПІДТВЕРДИТИ ОПЛАТУ',
      bodyHtml: `
        <div class="info-note">Загальна вартість за договором: <b>${formatMoney(total)} грн</b></div>
        <label class="field">Дата платежу *<input type="date" name="receipt_date" value="${escapeHtml(defaultDate)}"></label>
        <label class="field">Номер платіжного доручення / квитанції *<input name="receipt_number" value="${escapeHtml(app.receipt_number || '')}" placeholder="Напр.: 0.0.1234567890.1"></label>
        <label class="field">Сума оплати (грн) *<input type="number" step="0.01" name="paid_amount" value="${escapeHtml(app.paid_amount || total)}"></label>
        <label class="field">Графік оплати
          <select name="payment_schedule">
            <option value="100% одноразово" ${app.payment_schedule === '100% одноразово' ? 'selected' : ''}>100% одноразово</option>
            <option value="Помісячно" ${app.payment_schedule === 'Помісячно' ? 'selected' : ''}>Помісячно</option>
          </select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const receipt_date = m.querySelector('[name="receipt_date"]').value;
        const receipt_number = m.querySelector('[name="receipt_number"]').value.trim();
        const paid_amount = Number(m.querySelector('[name="paid_amount"]').value);
        const payment_schedule = m.querySelector('[name="payment_schedule"]').value;
        const errEl = m.querySelector('.error');

        if (!receipt_date || !receipt_number || !paid_amount || paid_amount <= 0) {
          errEl.textContent = 'Вкажіть дату платежу, номер квитанції та коректну суму оплати.';
          return false;
        }

        await updateRow('applications', app.id, {
          receipt_date,
          receipt_number,
          paid_amount,
          payment_schedule,
          payment_method: app.payer_type === 'legal' ? 'legal_transfer' : 'own_funds',
          financial_clearance: true,
          contract_status: 'Оплачено (допущено до наказу)'
        });
        await logAudit('contracts', 'REGISTER_PAYMENT', app.id, `Зареєстровано оплату за договором № ${app.contract_number}: ${formatMoney(paid_amount)} грн, квитанція № ${receipt_number}`);
        await loadData();
        draw();
      }
    });
  }

  /** 3. Прив’язати сертифікат на державний грант (Кат. 1–4) */
  function openBindDiiaGrantModal(app) {
    if (!app.contract_number || app.contract_terminated) {
      alert('Спершу необхідно сформувати діючий договір про навчання.');
      return;
    }

    if (app.study_form !== 'Денна') {
      alert('Відповідно до п. 24 Постанови КМУ № 1628 державний грант на навчання надається виключно за денною формою підготовки!');
      return;
    }

    const catCode = Number(app.category_code);
    if (catCode < 1 || catCode > 4 || !hasConfirmedGrantPrivilege(app.person_id, catCode)) {
      alert('Блокування: державний грант надається виключно особам категорій 1–4 із підтвердженою пільгою (is_confirmed = true) відповідно до пп. 1–4 п. 4 Постанови КМУ № 1628.');
      return;
    }

    const duration = getDurationMonths(app);
    const monthlyFee = getDefaultMonthlyRate(app);
    const monthlyGrant = Math.min(3000, monthlyFee);
    const totalGrant = monthlyGrant * duration;
    const totalCost = getTotalAmount(app);
    const diffTotal = Math.max(0, totalCost - totalGrant);

    openModal({
      title: `Прив'язка сертифіката на державний грант («Дія») — № ${app.contract_number}`,
      primaryBtnText: 'ПІДТВЕРДИТИ ГРАНТ',
      bodyHtml: `
        <div class="info-note">
          Категорія <b>${catCode}</b> підтверджена в картці ФО, форма навчання — <b>Денна</b>.<br>
          Кошти державного гранту перераховуються МОН напряму на рахунок ДТЕУ (до 3 000 грн/міс.).
        </div>
        <table class="kv-table" style="margin-bottom:10px;">
          <tr><th>Вартість за договором (${duration} міс.)</th><td>${formatMoney(totalCost)} грн (${formatMoney(monthlyFee)} грн/міс.)</td></tr>
          <tr><th>Розрахунковий розмір гранту</th><td><b>${formatMoney(totalGrant)} грн</b> (${formatMoney(monthlyGrant)} грн/міс.)</td></tr>
          <tr><th>Залишок доплати замовником</th><td>${diffTotal > 0 ? `<b style="color:#d32f2f;">${formatMoney(diffTotal)} грн</b>` : '<span class="badge-valid">0,00 грн (повне покриття грантом)</span>'}</td></tr>
        </table>
        <label class="field">Номер сертифіката з Порталу «Дія» *<input name="diia_cert_number" value="${escapeHtml(app.diia_cert_number || '')}" placeholder="DG-2026-XXXXXX"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const diia_cert_number = m.querySelector('[name="diia_cert_number"]').value.trim();
        if (!diia_cert_number) {
          m.querySelector('.error').textContent = 'Введіть номер сертифіката з Порталу «Дія».';
          return false;
        }

        await updateRow('applications', app.id, {
          diia_cert_number,
          grant_amount: totalGrant,
          payment_method: 'diia_grant',
          financial_clearance: true,
          contract_status: 'Покрито державним грантом (Кат. 1–4)'
        });
        await logAudit('contracts', 'BIND_DIIA_GRANT', app.id, `Прив'язано грантовий сертифікат «Дія» № ${diia_cert_number} на суму ${formatMoney(totalGrant)} грн`);
        await loadData();
        draw();
      }
    });
  }

  /** 4. Друк офіційного Договору про надання освітньої послуги (Постанова КМУ № 1628) */
  function printContractDocument(app) {
    if (!app.contract_number) {
      alert('Спершу сформуйте договір про навчання.');
      return;
    }
    const p = persons.find(x => Number(x.id) === Number(app.person_id)) || {};
    const sp = getStudyPlan(app);
    const duration = getDurationMonths(app);
    const monthlyRate = getDefaultMonthlyRate(app);
    const totalAmount = getTotalAmount(app);
    const isDay = String(app.study_form || '').toLowerCase().includes('ден');
    const isRemote = String(app.study_form || '').toLowerCase().includes('дистанц');
    const electiveStr = app.elective_subject === 'Іноземна мова' && app.elective_lang_detail
      ? `${app.elective_subject} (${app.elective_lang_detail})`
      : (app.elective_subject || '—');
    const hasThirdParty = app.payer_type && app.payer_type !== 'self';
    const contractDateFormatted = formatDateUA(app.contract_date || new Date().toISOString());

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Договір № ${escapeHtml(app.contract_number)}</title>
  <style>
    @page { size: A4; margin: 15mm 15mm 18mm 20mm; }
    body { font-family: "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.3; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 15mm 15mm 18mm 20mm; box-sizing: border-box; position: relative; }
    @media print { .page { width: auto; min-height: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .top-right { text-align: right; font-size: 9.5pt; margin-bottom: 10px; line-height: 1.25; }
    .title { text-align: center; font-weight: bold; font-size: 12pt; margin: 10px 0 6px 0; }
    .date-city { display: flex; justify-content: space-between; margin-bottom: 12px; }
    p { margin: 4px 0; text-align: justify; text-indent: 10mm; }
    p.no-indent { text-indent: 0; }
    .section-title { text-align: center; font-weight: bold; font-size: 11pt; margin: 12px 0 6px 0; text-indent: 0; }
    .val { font-weight: bold; text-decoration: underline; }
    .hint { display: block; text-align: center; font-size: 8.5pt; color: #222; margin-top: 1px; margin-bottom: 4px; text-indent: 0; }
    .hint-inline { font-size: 8.5pt; color: #222; }
    table.requisites { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 10pt; }
    table.requisites td { vertical-align: top; padding: 4px 6px; width: 50%; border: 1px solid #000; }
    table.signs { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 10.5pt; }
    table.signs td { vertical-align: top; padding: 6px 10px 0 0; width: 50%; }
    .notes { font-size: 8.5pt; margin-top: 14px; border-top: 1px solid #000; padding-top: 5px; line-height: 1.25; }
    .notes p { text-indent: 0; margin: 2px 0; }
  </style>
</head>
<body>
  <div class="page">
    <div class="top-right">
      Форма адаптована відповідно до Постанови КМУ<br>
      від 10.12.2025 № 1628 (у редакції Постанови КМУ від 20.05.2026 № 635)<br>
      Додаток до Правил прийому / Положення про підготовче відділення
    </div>

    <div class="title">
      ДОГОВІР № <span class="val">${escapeHtml(app.contract_number)}</span><br>
      про підготовку слухача підготовчого відділення<br>
      «Відкритий шлях до вищої освіти» у закладі вищої освіти
    </div>

    <div class="date-city">
      <div><b>м. Київ</b></div>
      <div><b>${escapeHtml(contractDateFormatted)}</b></div>
    </div>

    <p class="no-indent">
      <span class="val">Державний торговельно-економічний університет</span>,
      неприбутковий заклад державної форми власності
      в особі <span class="val">ректора Мазаракі Анатолія Антоновича</span>,
      що діє на підставі <span class="val">Статуту</span>
      (далі — <strong>Заклад</strong>), з однієї сторони,
    </p>

    <p class="no-indent">
      та вступник <span class="val">${escapeHtml(personName(p))}</span>
      (далі — <strong>Вступник</strong>)
      ${hasThirdParty ? `та замовник / законний представник <span class="val">${escapeHtml(app.payer_name || '—')}</span>` : ''}
      з іншої сторони (разом — <strong>Сторони</strong>), уклали цей договір про нижченаведене.
    </p>

    <div class="section-title">1. Загальні питання</div>
    <p>1.1. Предметом договору є надання освітньої послуги з підготовки Вступника на підготовчому відділенні «Відкритий шлях до вищої освіти» Закладу відповідно до Порядку реалізації експериментального проекту підготовки слухачів підготовчого відділення «Відкритий шлях до вищої освіти» у закладах вищої освіти, затвердженого постановою Кабінету Міністрів України від 10 грудня 2025 р. № 1628 (із змінами, внесеними постановою Кабінету Міністрів України від 20 травня 2026 р. № 635) (далі — Порядок).</p>
    <p>1.2. Заклад бере на себе зобов’язання:</p>
    <p>1.2.1. Зарахувати Вступника слухачем підготовчого відділення після розгляду приймальною комісією поданої заяви, перевірки відповідності вимогам участі в експериментальному проекті та виконання умов укладення цього договору.</p>
    <p>1.2.2. Здійснити підготовку Вступника за ${isDay ? '☑' : '☐'} денною / ${isRemote ? '☑' : '☐'} дистанційною формою підготовки за освітньою програмою <span class="val">${escapeHtml(sp?.plan_name || '—')}</span>, тривалістю <span class="val">${escapeHtml(duration)}</span> місяців, з обсягом кожного обов’язкового навчального предмета не менше ніж 90 годин безпосередньої участі слухачів в освітньому процесі та навчальним предметом на вибір: <span class="val">${escapeHtml(electiveStr)}</span>.</p>
    <p>1.3. Після зарахування до Закладу на підставі наказу керівника Вступник набуває статусу слухача підготовчого відділення (далі — <strong>Слухач</strong>).</p>
    <p>1.4. Слухачі підготовчого відділення, які повністю виконали навчальний план та успішно склали випускні екзамени, отримують <strong>свідоцтво про навчання на підготовчому відділенні в електронній формі</strong>.</p>
    <p>1.5. Випускники підготовчого відділення в рік отримання свідоцтва у разі вступу на навчання для здобуття вищої освіти до Закладу на спеціальності, яким надається особлива підтримка, отримують <strong>15 додаткових балів</strong> до конкурсного бала за особливі успіхи у навчанні.</p>

    <div class="section-title">2. Обов’язки та права сторін</div>
    <p>2.1. Заклад зобов’язаний здійснювати підготовку Слухача на рівні вимог освітньої програми, забезпечити поселення Слухачів денної форми у гуртожиток (за потреби) та своєчасно вносити дані до ЄДЕБО.</p>
    <p>2.2. Заклад має право:</p>
    <p>2.2.3. Не допустити Слухача до занять або випускних екзаменів у разі наявності заборгованості з оплати за навчання.</p>
    <p>2.2.4. Розірвати цей договір в односторонньому порядку та відрахувати Слухача у разі непочатку навчання без поважних причин протягом <strong>10 календарних днів</strong> від дати його початку або за наявності заборгованості з оплати освітньої послуги.</p>
    <p>2.3. Слухач зобов’язаний дотримуватися вимог законодавства, правил внутрішнього розпорядку, Кодексу академічної доброчесності та своєчасно складати випускні екзамени.</p>
    <p>2.4. Слухач категорій 1–4 на денній формі за кошти фізичних осіб має право на отримання державного гранта на навчання (через Портал «Дія»), компенсації проживання у гуртожитку та споживчої допомоги відповідно до Порядку.</p>

    <div class="section-title">3. Фінансування навчання та порядок оплати</div>
    <p>3.1. Фінансування навчання на підготовчому відділенні здійснюється:<br>
      ☐ за рахунок коштів державного бюджету;<br>
      ☑ за рахунок коштів фізичних та/або юридичних осіб (у тому числі з можливістю покриття за рахунок державного гранта «Відкритий шлях до вищої освіти»).</p>
    <p>3.2. Вартість навчання за один місяць становить <span class="val">${escapeHtml(formatMoney(monthlyRate))}</span> грн. Загальна вартість навчання за весь період (<span class="val">${escapeHtml(duration)}</span> міс.) становить <span class="val">${escapeHtml(formatMoney(totalAmount))}</span> грн.</p>
    <p>3.3. У разі надання Слухачеві державного гранта на навчання відповідно до пунктів 24–27 Порядку його розмір визначається як добуток тривалості навчання (у місяцях) та вартості одного місяця навчання, але не більше <strong>3 000 (трьох тисяч) гривень на місяць</strong>. ${app.diia_cert_number ? `Прив’язаний сертифікат «Дія»: <b>${escapeHtml(app.diia_cert_number)}</b> (сума гранту: ${escapeHtml(formatMoney(app.grant_amount || 0))} грн).` : ''}</p>
    <p>3.4. Оплата різниці між фактичною вартістю навчання та розміром державного гранта (або повної вартості у разі неотримання гранта) здійснюється на рахунок Закладу.</p>
    <p>3.5. Призначення платежу має містити ПІБ Слухача, номер договору та формулювання: <b>«За навчання на підготовчому відділенні “Відкритий шлях до вищої освіти”»</b>.</p>

    <div class="section-title">4. Відповідальність сторін</div>
    <p>4.1. У разі невиконання чи неналежного виконання зобов’язань за цим договором Сторони несуть відповідальність відповідно до законодавства України.</p>
    <p>4.2. У разі відрахування Слухача, який отримував державний грант на навчання, його надання припиняється, а залишок невикористаних коштів гранта повертається Закладом до державного бюджету.</p>

    <div class="section-title">5. Строк дії договору, порядок внесення змін та інші умови</div>
    <p>5.1. Договір набирає чинності з моменту його підписання Сторонами (або акцептування з накладенням КЕП) і діє до повного виконання зобов’язань.</p>
    <p>5.2. Договір складений українською мовою у двох примірниках, що мають однакову юридичну силу.</p>
    <p>5.3. Сторони надають згоду на обробку персональних даних (зокрема в ЄДЕБО, МОН та через Портал «Дія») відповідно до Закону України «Про захист персональних даних».</p>

    <div class="section-title">6. Реквізити та підписи сторін</div>
    <table class="requisites">
      <tr>
        <td>
          <strong>6.1. Заклад:</strong><br>
          Державний торговельно-економічний університет<br>
          Місцезнаходження: 02156, м. Київ, вул. Кіото, 19<br>
          Код ЄДРПОУ: 44470624<br>
          Ректор: Мазаракі Анатолій Антонович
        </td>
        <td>
          <strong>6.2. Вступник (Слухач):</strong><br>
          ПІБ: ${escapeHtml(personName(p))}<br>
          Паспорт: ${escapeHtml(p.id_doc_type || 'Паспорт')} ${escapeHtml(p.id_doc_series || '')} ${escapeHtml(p.id_doc_number || '—')}<br>
          РНОКПП: ${escapeHtml(p.rnokpp_refusal ? 'відмова' : (p.rnokpp || '—'))}<br>
          Тел.: ${escapeHtml(p.phone || '—')}
          ${hasThirdParty ? `<br><br><strong>6.3. ${app.payer_type === 'legal' ? 'Замовник (юрособа)' : 'Законний представник'}:</strong><br>
          ${escapeHtml(app.payer_name || '—')}<br>
          ${app.payer_type === 'legal' ? 'ЄДРПОУ' : 'РНОКПП'}: ${escapeHtml(app.payer_rnokpp || '—')}<br>
          ${app.payer_type === 'legal' ? `IBAN: ${escapeHtml(app.payer_iban || '—')}<br>Банк: ${escapeHtml(app.payer_bank || '—')}` : `Паспорт: ${escapeHtml(app.payer_passport || '—')}`}<br>
          Тел.: ${escapeHtml(app.payer_phone || '—')}` : ''}
        </td>
      </tr>
    </table>

    <table class="signs">
      <tr>
        <td><strong>Заклад</strong><br><br>______________ / А. А. Мазаракі /<br><span class="hint-inline">М.П.</span></td>
        <td><strong>Вступник (Слухач)</strong><br><br>______________ / ${escapeHtml(personName(p))} /
          ${hasThirdParty ? `<br><br><strong>Замовник / Представник</strong><br><br>______________ / ${escapeHtml(app.payer_name || '')} /` : ''}
        </td>
      </tr>
    </table>
    <div class="notes">
      <p>* Сформовано в ІАС «Підготовче відділення — Відкритий шлях до вищої освіти» (ДТЕУ).</p>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Договір № ${app.contract_number}`,
      html,
      `Договір_${app.contract_number}_${p.last_name || 'вступник'}`
    );
  }

  /** 5. Масовий фінансовий допуск до наказу */
  function openBatchClearanceModal(selected) {
    const withContract = selected.filter(a => Boolean(a.contract_number) && !a.contract_terminated);
    if (withContract.length === 0) {
      alert('Серед обраних заяв немає записів з укладеним діючим договором.');
      return;
    }

    openModal({
      title: `Масовий фінансовий допуск до наказу (${withContract.length} договорів)`,
      primaryBtnText: 'ДОПУСТИТИ ДО НАКАЗУ',
      bodyHtml: `
        <div class="info-note">Буде підтверджено надходження коштів за зведеною банківською випискою для <b>${withContract.length}</b> договорів.</div>
        <label class="field">Номер зведеної банківської виписки *<input name="statement_number" placeholder="Виписка № 45/БВ"></label>
        <label class="field">Дата виписки *<input type="date" name="statement_date" value="${new Date().toISOString().slice(0, 10)}"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const statement_number = m.querySelector('[name="statement_number"]').value.trim();
        const statement_date = m.querySelector('[name="statement_date"]').value;
        if (!statement_number || !statement_date) {
          m.querySelector('.error').textContent = 'Вкажіть номер та дату зведеної банківської виписки.';
          return false;
        }

        for (const a of withContract) {
          await updateRow('applications', a.id, {
            financial_clearance: true,
            receipt_number: a.receipt_number || statement_number,
            receipt_date: a.receipt_date || statement_date,
            paid_amount: a.paid_amount || getTotalAmount(a),
            contract_status: 'Оплачено (допущено до наказу)'
          });
          await logAudit('contracts', 'BATCH_FINANCIAL_CLEARANCE', a.id, `Масовий допуск за випискою № ${statement_number} від ${statement_date}`);
        }
        await loadData();
        draw();
      }
    });
  }

  /** 6. Розірвати / Анулювати договір */
  function openTerminateContractModal(app) {
    if (app.status === 'До наказу') {
      alert('Розірвання договору заблоковано: заява вже включена до наказу № ' + (app.order_number || '') + '. Спершу вилучіть заяву з наказу.');
      return;
    }
    if (app.contract_terminated) {
      alert('Цей договір уже розірвано / анульовано.');
      return;
    }

    openModal({
      title: `Розірвати / Анулювати договір — № ${app.contract_number || app.id}`,
      primaryBtnText: 'РОЗІРВАТИ ДОГОВІР',
      bodyHtml: `
        <div class="warn-note">Увага! Договір буде переведено у недіючий статус, а фінансовий допуск до наказу — скасовано.</div>
        <label class="field">Підстава розірвання *
          <select name="reason_preset">
            <option value="За згодою сторін">За згодою сторін</option>
            <option value="Несплата за навчання">Несплата за навчання</option>
            <option value="Відмова вступника">Відмова вступника</option>
            <option value="Інше">Інше</option>
          </select>
        </label>
        <label class="field">Уточнення (за потреби)<input name="reason_note" placeholder="Номер заяви про розірвання тощо"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const preset = m.querySelector('[name="reason_preset"]').value;
        const note = m.querySelector('[name="reason_note"]').value.trim();
        const contract_terminated_reason = note ? `${preset} (${note})` : preset;

        await updateRow('applications', app.id, {
          contract_terminated: true,
          financial_clearance: false,
          contract_terminated_reason,
          contract_status: 'Договір розірвано / Анульовано'
        });
        await logAudit('contracts', 'TERMINATE_CONTRACT', app.id, `Розірвано договір № ${app.contract_number || app.id}. Підстава: ${contract_terminated_reason}`);
        await loadData();
        draw();
      }
    });
  }

  function matchStep(a, stepIndex) {
    if (stepIndex === 0) return !a.contract_terminated;
    if (stepIndex === 1) return !a.contract_number && !a.contract_terminated;
    if (stepIndex === 2) return Boolean(a.contract_number) && !a.financial_clearance && !a.contract_terminated;
    if (stepIndex === 3) return a.payment_method === 'diia_grant' && a.financial_clearance === true && !a.contract_terminated;
    if (stepIndex === 4) return a.financial_clearance === true && !a.contract_terminated;
    if (stepIndex === 5) return a.contract_terminated === true;
    return true;
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));

    const basePool = apps.filter(a => {
      if (!a.funding_source?.includes('фізичних')) return false;
      const inRelevantStatus = a.status === 'Рекомендовано' || a.status === 'До наказу' || a.contract_terminated === true;
      return inRelevantStatus;
    });

    const steps = CONTRACT_STEPS.map((label, i) => ({
      label,
      count: basePool.filter(a => (i === 5 || !hideInactive || !a.contract_terminated) && matchStep(a, i)).length
    }));

    const rows = basePool
      .filter(a => activeStep === 5 || !hideInactive || !a.contract_terminated)
      .filter(a => matchStep(a, activeStep))
      .map(r => ({ ...r, active: !r.contract_terminated }));

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => { activeStep = i; draw(); });

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID заяви' },
        { key: 'financial_clearance', label: 'Допуск', render: r => statusBadge(r.financial_clearance === true && !r.contract_terminated) },
        { key: 'person_id', label: 'ПІБ вступника', render: r => {
          const p = pMap.get(r.person_id);
          return `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(p))}</button>`;
        }},
        { key: 'contract_number', label: '№ договору', render: r => escapeHtml(r.contract_number || '—') },
        { key: 'contract_date', label: 'Дата', render: r => escapeHtml(formatDateUA(r.contract_date)) },
        { key: 'payer_name', label: 'Замовник (платник)', render: r => {
          const p = pMap.get(r.person_id);
          return escapeHtml(r.payer_name || personName(p));
        }},
        { key: 'payment_method', label: 'Спосіб оплати', render: r => escapeHtml(getPaymentMethodLabel(r)) },
        { key: 'total_amount', label: 'Вартість (грн)', render: r => escapeHtml(formatMoney(getTotalAmount(r))) },
        { key: 'paid_amount', label: 'Оплачено / Грант (грн)', render: r => {
          if (r.payment_method === 'diia_grant' && r.diia_cert_number) {
            return `<b>${escapeHtml(formatMoney(r.grant_amount || 0))}</b> (${escapeHtml(r.diia_cert_number)})`;
          }
          return `<b>${escapeHtml(formatMoney(r.paid_amount || 0))}</b>`;
        }},
        { key: 'contract_status', label: 'Статус договору', render: r => {
          if (r.contract_terminated) return '<span class="badge-invalid">Договір розірвано / Анульовано</span>';
          if (r.contract_status) return escapeHtml(r.contract_status);
          if (!r.contract_number) return 'Очікує укладення договору';
          return r.financial_clearance ? 'Оплачено (допущено до наказу)' : 'Договір укладено (очікує оплату / грант)';
        }}
      ],
      rows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Сформувати / Редагувати договір про навчання', min: 1, max: 1, onClick: ([r]) => openContractFormModal(r) },
        { label: 'Зареєструвати оплату (квитанцію)', min: 1, max: 1, onClick: ([r]) => openRegisterPaymentModal(r) },
        { label: 'Прив\'язати сертифікат на державний грант («Дія»)', min: 1, max: 1, onClick: ([r]) => openBindDiiaGrantModal(r) },
        { label: 'Друк договору про навчання (А4)', min: 1, max: 1, onClick: ([r]) => printContractDocument(r) },
        { label: 'Масовий фінансовий допуск до наказу', min: 1, onClick: sel => openBatchClearanceModal(sel) },
        { label: 'Розірвати / Анулювати договір', min: 1, max: 1, onClick: ([r]) => openTerminateContractModal(r) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });
  }

  await loadData();
  draw();
}

/**
 * Повноцінний модуль «Накази про зарахування» (#orders)
 * за логікою Розділу 3.8 Керівництва ЄДЕБО (таблиця enrollment_orders).
 */
export async function renderOrdersModule(workspace) {
  const pageTitle = 'Накази про зарахування';
  let orders = [];
  let apps = [];
  let persons = [];
  let privs = [];
  let studyPlans = [];
  let students = [];
  let hideInactive = true;

  async function loadData() {
    const [oRes, aRes, pRes, prRes, spRes, sRes] = await Promise.all([
      supabase.from('enrollment_orders').select('*').order('id', { ascending: false }),
      supabase.from('applications').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('privileged_categories').select('person_id, category_code, is_confirmed'),
      supabase.from('study_plans').select('*').order('plan_name'),
      supabase.from('students_pv').select('id, person_id, application_id')
    ]);
    if (oRes.error) throw oRes.error;
    orders = oRes.data || [];
    apps = aRes.data || [];
    persons = pRes.data || [];
    privs = prRes.data || [];
    studyPlans = spRes.data || [];
    students = sRes.data || [];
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

  function getOrderApps(order) {
    return apps.filter(a => a.order_number && a.order_number === order.order_number);
  }

  function getOrphanOrderNumbers() {
    const existingNums = new Set(orders.map(o => String(o.order_number || '').trim()).filter(Boolean));
    const orphans = new Map();
    for (const a of apps) {
      const num = String(a.order_number || '').trim();
      if (a.status === 'До наказу' && num && !existingNums.has(num)) {
        if (!orphans.has(num)) {
          orphans.set(num, { order_number: num, order_date: a.order_date || '', enrollment_wave: a.enrollment_wave || 'До 1 грудня', funding_source: a.funding_source || 'Кошти фізичних та/або юридичних осіб', study_form: a.study_form || 'Денна', count: 0 });
        }
        orphans.get(num).count++;
      }
    }
    return [...orphans.values()];
  }

  function openCreateOrderModal(prefill = null) {
    openModal({
      title: 'Створити наказ про зарахування',
      primaryBtnText: 'СТВОРИТИ НАКАЗ',
      wide: true,
      bodyHtml: `
        <div class="form-grid">
          <label class="field">Номер наказу *<input name="order_number" value="${escapeHtml(prefill?.order_number || '')}" placeholder="Наприклад: 125-ОД"></label>
          <label class="field">Дата наказу *<input type="date" name="order_date" value="${escapeHtml(prefill?.order_date || '')}"></label>
          <label class="field">Номер протоколу ПК *<input name="protocol_number" placeholder="Протокол № 12"></label>
          <label class="field">Дата протоколу *<input type="date" name="protocol_date"></label>
          <label class="field">Дата зарахування *<input type="date" name="enrollment_date" value="${escapeHtml(prefill?.order_date || '')}"></label>
          <label class="field">Хвиля зарахування *
            <select name="enrollment_wave">
              <option value="До 1 грудня" ${prefill?.enrollment_wave === 'До 1 грудня' ? 'selected' : ''}>До 1 грудня</option>
              <option value="До 1 березня" ${prefill?.enrollment_wave === 'До 1 березня' ? 'selected' : ''}>До 1 березня</option>
            </select>
          </label>
          <label class="field">Джерело фінансування *
            <select name="funding_source">
              <option value="Кошти фізичних та/або юридичних осіб" ${!prefill?.funding_source || prefill.funding_source.includes('фізичних') ? 'selected' : ''}>Кошти фізичних та/або юридичних осіб</option>
              <option value="Кошти державного бюджету" ${prefill?.funding_source?.includes('бюджет') ? 'selected' : ''}>Кошти державного бюджету</option>
            </select>
          </label>
          <label class="field">Форма навчання *
            <select name="study_form">
              <option value="Денна" ${prefill?.study_form === 'Денна' ? 'selected' : ''}>Денна</option>
              <option value="Дистанційна" ${prefill?.study_form === 'Дистанційна' ? 'selected' : ''}>Дистанційна</option>
            </select>
          </label>
          <label class="field">Посада керівника<input name="rector_position" value="Ректор"></label>
          <label class="field">ПІБ керівника<input name="rector_name" placeholder="Мазаракі А. А."></label>
          <label class="field">Місто<input name="city" value="Київ"></label>
        </div>
        <p class="error" id="order-form-error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#order-form-error');
        const order_number = val('order_number');
        const order_date = val('order_date');
        const protocol_number = val('protocol_number');
        const protocol_date = val('protocol_date');
        const enrollment_date = val('enrollment_date');

        if (!order_number || !order_date || !protocol_number || !protocol_date || !enrollment_date) {
          errEl.textContent = 'Заповніть усі обов’язкові поля (позначені *).';
          return false;
        }

        const created = await insertRow('enrollment_orders', {
          order_number,
          order_date,
          protocol_number,
          protocol_date,
          enrollment_date,
          enrollment_wave: val('enrollment_wave'),
          funding_source: val('funding_source'),
          study_form: val('study_form'),
          rector_position: val('rector_position') || 'Ректор',
          rector_name: val('rector_name') || '',
          city: val('city') || 'Київ',
          kep_vo_signed: false,
          kep_rector_signed: false,
          cards_generated: false
        });
        await logAudit('enrollment_orders', 'CREATE_ORDER', created.id, `Створено наказ №${order_number} від ${order_date}`);
        await loadData();
        draw();
      }
    });
  }

  function openOrderDetailsModal(order, filterByOrderParams = true) {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));
    const includedApps = getOrderApps(order);
    const allRecommended = apps.filter(a => a.status === 'Рекомендовано');
    const recommendedApps = filterByOrderParams
      ? allRecommended.filter(a =>
          (!order.enrollment_wave || a.enrollment_wave === order.enrollment_wave) &&
          (!order.study_form || a.study_form === order.study_form) &&
          (!order.funding_source || a.funding_source === order.funding_source)
        )
      : allRecommended;
    const locked = Boolean(order.cards_generated);

    const includedRowsHtml = includedApps.map(a => `
      <tr>
        <td>${escapeHtml(a.id)}</td>
        <td><button type="button" class="person-link" data-person-id="${escapeHtml(a.person_id)}">${escapeHtml(personName(pMap.get(a.person_id)))}</button></td>
        <td>${escapeHtml(a.category_code || '—')}</td>
        <td>${escapeHtml(spMap.get(a.study_plan_id) || '—')}</td>
        <td>${escapeHtml(a.study_form || '—')}</td>
        <td>${locked ? '—' : `<button type="button" class="btn small secondary btn-remove-app" data-app-id="${escapeHtml(a.id)}">ВИЛУЧИТИ</button>`}</td>
      </tr>`).join('') || '<tr><td colspan="6">У наказі ще немає включених заяв</td></tr>';

    const recRowsHtml = recommendedApps.map(a => {
      const hasOD = a.originals_submitted === true;
      const isContract = Boolean(a.funding_source?.includes('фізичних'));
      const hasFin = !isContract || (a.financial_clearance === true && !a.contract_terminated);
      const canInclude = hasOD && hasFin;

      const reasons = [];
      if (!hasOD) reasons.push('немає ОД');
      if (!hasFin) reasons.push('немає оплати / гранту');
      const reasonTitle = reasons.length ? `Заблоковано: ${reasons.join(', ')}` : '';

      return `
      <tr class="${canInclude ? '' : 'inactive'}">
        <td class="check-col">
          <input type="checkbox" class="rec-check" value="${escapeHtml(a.id)}" ${canInclude ? '' : `disabled title="${escapeHtml(reasonTitle)}"`}>
        </td>
        <td>${escapeHtml(a.id)}</td>
        <td>${statusBadge(hasOD)}${hasOD ? '' : ' <span style="color:#d32f2f;font-size:11px;">(немає ОД)</span>'}</td>
        <td>${isContract ? `${statusBadge(hasFin)}${hasFin ? '' : ' <span style="color:#d32f2f;font-size:11px;">(немає оплати / гранту)</span>'}` : 'Бюджет'}</td>
        <td><button type="button" class="person-link" data-person-id="${escapeHtml(a.person_id)}">${escapeHtml(personName(pMap.get(a.person_id)))}</button></td>
        <td>${escapeHtml(a.category_code || '—')}</td>
        <td>${escapeHtml(spMap.get(a.study_plan_id) || '—')}</td>
        <td>${escapeHtml(a.study_form || '—')} / ${escapeHtml(a.enrollment_wave || '—')}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="8">Рекомендованих заяв за вибраними параметрами немає</td></tr>';

    const modal = openModal({
      title: `Склад наказу № ${order.order_number} від ${order.order_date}`,
      primaryBtnText: 'ЗАКРИТИ',
      wide: true,
      bodyHtml: `
        ${locked ? '<div class="warn-note">Картки слухачів (СКЗ) вже сформовано. Редагування складу наказу заблоковано.</div>' : ''}
        <div class="card-section">
          <div class="card-section-title">Реквізити наказу</div>
          <div class="card-section-body">
            <table class="kv-table">
              <tr><th>Номер / Дата наказу</th><td><b>${escapeHtml(order.order_number)}</b> від ${escapeHtml(order.order_date)}</td></tr>
              <tr><th>Протокол ПК</th><td>№ ${escapeHtml(order.protocol_number || '—')} від ${escapeHtml(order.protocol_date || '—')}</td></tr>
              <tr><th>Дата зарахування / Хвиля</th><td>${escapeHtml(order.enrollment_date || '—')} (${escapeHtml(order.enrollment_wave || '—')})</td></tr>
              <tr><th>Фінансування / Форма</th><td>${escapeHtml(order.funding_source || '—')} / ${escapeHtml(order.study_form || '—')}</td></tr>
              <tr><th>Керівник / Місто</th><td>${escapeHtml(order.rector_position || 'Ректор')} ${escapeHtml(order.rector_name || '—')}, м. ${escapeHtml(order.city || 'Київ')}</td></tr>
              <tr><th>Підписи та СКЗ</th><td>КЕП ВО: ${statusBadge(order.kep_vo_signed)} &nbsp; КЕП Керівника: ${statusBadge(order.kep_rector_signed)} &nbsp; СКЗ: ${statusBadge(order.cards_generated)}</td></tr>
            </table>
          </div>
        </div>
        ${!locked ? `
        <div class="card-section">
          <div class="card-section-title" style="display:flex;justify-content:space-between;align-items:center;">
            <span>Пакетне включення заяв у статусі «Рекомендовано» (${recommendedApps.length})</span>
            <label style="font-weight:400;cursor:pointer;">
              <input type="checkbox" id="chk-filter-order" ${filterByOrderParams ? 'checked' : ''}> Тільки за параметрами наказу
            </label>
          </div>
          <div class="card-section-body">
            <div class="info-note">Для бюджетних заяв обов’язкова позначка <b>ОД</b>. Для контрактних заяв обов’язкові обидві умови: <b>ОД</b> та <b>Опл. / Грант</b>.</div>
            <div style="margin-bottom:6px;display:flex;justify-content:flex-end;">
              <button type="button" class="btn small" id="btn-batch-add-apps" disabled>ВКЛЮЧИТИ ОБРАНІ ДО НАКАЗУ (0)</button>
            </div>
            <table>
              <thead>
                <tr>
                  <th class="check-col"><input type="checkbox" id="rec-check-all" aria-label="Вибрати всі"></th>
                  <th>ID</th>
                  <th>ОД</th>
                  <th>Опл./Грант</th>
                  <th>ПІБ особи</th>
                  <th>Кат.</th>
                  <th>Освітня програма</th>
                  <th>Форма / Хвиля</th>
                </tr>
              </thead>
              <tbody>${recRowsHtml}</tbody>
            </table>
          </div>
        </div>` : ''}
        <div class="card-section">
          <div class="card-section-title">Включені заяви (${includedApps.length})</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th>ID</th><th>ПІБ особи</th><th>Кат.</th><th>Освітня програма</th><th>Форма</th><th>Дія</th></tr></thead>
              <tbody>${includedRowsHtml}</tbody>
            </table>
          </div>
        </div>
      `
    });

    bindPersonLinks(modal, { onRefresh: async () => { await loadData(); draw(); } });

    if (!locked) {
      const chkFilter = modal.querySelector('#chk-filter-order');
      const chkAll = modal.querySelector('#rec-check-all');
      const btnBatchAdd = modal.querySelector('#btn-batch-add-apps');
      const getEnabledChecks = () => [...modal.querySelectorAll('.rec-check:not(:disabled)')];
      const getChecked = () => [...modal.querySelectorAll('.rec-check:checked:not(:disabled)')];

      const refreshBtn = () => {
        const count = getChecked().length;
        btnBatchAdd.disabled = count === 0;
        btnBatchAdd.textContent = `ВКЛЮЧИТИ ОБРАНІ ДО НАКАЗУ (${count})`;
      };

      chkFilter?.addEventListener('change', () => {
        openOrderDetailsModal(order, chkFilter.checked);
      });

      chkAll?.addEventListener('change', () => {
        getEnabledChecks().forEach(c => { c.checked = chkAll.checked; });
        refreshBtn();
      });

      modal.querySelectorAll('.rec-check').forEach(c => {
        c.addEventListener('change', () => {
          const all = getEnabledChecks();
          chkAll.checked = all.length > 0 && getChecked().length === all.length;
          refreshBtn();
        });
      });

      btnBatchAdd?.addEventListener('click', async e => {
        e.preventDefault();
        e.stopPropagation();
        const ids = getChecked().map(c => Number(c.value));
        if (ids.length === 0) return;
        btnBatchAdd.disabled = true;
        for (const appId of ids) {
          await updateRow('applications', appId, {
            status: 'До наказу',
            order_number: order.order_number,
            order_date: order.order_date,
            enrollment_wave: order.enrollment_wave
          });
        }
        await logAudit('enrollment_orders', 'BATCH_ADD_APPS_TO_ORDER', order.id, `Пакетно додано ${ids.length} заяв до наказу №${order.order_number}`);
        await loadData();
        draw();
        openOrderDetailsModal(order, filterByOrderParams);
      });

      modal.querySelectorAll('.btn-remove-app').forEach(btn => {
        btn.addEventListener('click', async e => {
          e.preventDefault();
          e.stopPropagation();
          const appId = btn.dataset.appId;
          await updateRow('applications', Number(appId), {
            status: 'Рекомендовано',
            order_number: null,
            order_date: null
          });
          await logAudit('enrollment_orders', 'REMOVE_APP_FROM_ORDER', order.id, `Вилучено заяву ID ${appId} із наказу №${order.order_number}`);
          await loadData();
          draw();
          openOrderDetailsModal(order, filterByOrderParams);
        });
      });
    }
  }

  function printOrderForm(order) {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));
    const includedApps = getOrderApps(order);

    const rowsHtml = includedApps.map((a, idx) => {
      const p = pMap.get(a.person_id);
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(personName(p))}</td>
          <td>${escapeHtml(p?.rnokpp || 'Відмова')}</td>
          <td style="text-align:center;">${escapeHtml(a.category_code || '—')}</td>
          <td>${escapeHtml(spMap.get(a.study_plan_id) || '—')}</td>
          <td>${escapeHtml(a.study_form || '—')}</td>
          <td>${escapeHtml(a.funding_source || '—')}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="7" style="text-align:center;">Список осіб порожній</td></tr>';

    const win = window.open('', '_blank', 'width=960,height=800');
    if (!win) {
      alert('Дозвольте спливаючі вікна у браузері для друку наказу.');
      return;
    }

    win.document.write(`<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Наказ № ${escapeHtml(order.order_number)} (Форма № Н-1.03.1)</title>
  <style>
    body { font-family: "Times New Roman", serif; font-size: 13pt; color: #000; margin: 25mm 20mm; line-height: 1.4; }
    .top-right { text-align: right; font-size: 10pt; margin-bottom: 18px; }
    .header { text-align: center; font-weight: bold; margin-bottom: 18px; }
    .meta { display: flex; justify-content: space-between; margin-bottom: 18px; }
    h3 { text-align: center; text-transform: uppercase; margin: 16px 0 10px; }
    p { text-indent: 12mm; text-align: justify; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 11pt; }
    th, td { border: 1px solid #000; padding: 4px 6px; }
    th { background: #f2f2f2; }
    .sign { display: flex; justify-content: space-between; margin-top: 32px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:14px;text-align:right;">
    <button onclick="window.print()" style="padding:6px 14px;font-size:12pt;cursor:pointer;">ДРУКУВАТИ</button>
  </div>
  <div class="top-right">
    ЗАТВЕРДЖЕНО<br>
    Наказ Міністерства освіти і науки України<br>
    <b>Форма № Н-1.03.1</b>
  </div>
  <div class="header">
    МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
    ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
    (Підготовче відділення «Відкритий шлях до вищої освіти»)
  </div>
  <h3>НАКАЗ</h3>
  <div class="meta">
    <span>м. ${escapeHtml(order.city || 'Київ')}</span>
    <span><b>${escapeHtml(order.order_date || '—')}</b></span>
    <span>№ <b>${escapeHtml(order.order_number || '—')}</b></span>
  </div>
  <p><b>Про зарахування слухачів підготовчого відділення (0 курс)</b></p>
  <p>Відповідно до Постанови Кабінету Міністрів України № 1628 та на підставі рішення приймальної комісії (протокол № ${escapeHtml(order.protocol_number || '—')} від ${escapeHtml(order.protocol_date || '—')})</p>
  <p><b>НАКАЗУЮ:</b></p>
  <p>Зарахувати слухачами підготовчого відділення з ${escapeHtml(order.enrollment_date || '—')} (хвиля зарахування: ${escapeHtml(order.enrollment_wave || '—')}, форма навчання: ${escapeHtml(order.study_form || '—')}, джерело фінансування: ${escapeHtml(order.funding_source || '—')}) осіб згідно з додатком до цього наказу (всього: ${includedApps.length} осіб).</p>
  <div class="sign">
    <span><b>${escapeHtml(order.rector_position || 'Ректор')}</b></span>
    <span>_____________________ / ${escapeHtml(order.rector_name || '______________')} /</span>
  </div>
  <h3 style="margin-top:34px;font-size:12pt;">Додаток до наказу № ${escapeHtml(order.order_number)} від ${escapeHtml(order.order_date)}</h3>
  <table>
    <thead>
      <tr>
        <th>№ з/п</th>
        <th>ПІБ слухача</th>
        <th>РНОКПП</th>
        <th>Кат.</th>
        <th>Освітня програма</th>
        <th>Форма</th>
        <th>Джерело фінансування</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`);
    win.document.close();
  }

  /**
   * Сформувати картки слухачів (СКЗ) за стандартом ЄДЕБО (стор. 53–54 Керівництва):
   * без поля коду групи (group_code залишається NULL).
   */
  function openGenerateCardsFromOrderModal(order) {
    if (!order.kep_vo_signed || !order.kep_rector_signed) {
      alert('Формування карток слухачів (СКЗ) доступне лише після підписання наказу обома КЕП (КЕП ВО та КЕП Керівника).');
      return;
    }
    if (order.cards_generated) {
      alert('Для цього наказу картки слухачів (СКЗ) уже сформовано.');
      return;
    }

    const orderApps = getOrderApps(order);
    const withoutCards = orderApps.filter(a => !students.some(s =>
      Number(s.application_id) === Number(a.id) ||
      Number(s.person_id) === Number(a.person_id)
    ));

    if (withoutCards.length === 0) {
      alert('У наказі немає заяв без існуючих карток слухачів у students_pv.');
      return;
    }

    const firstPlan = studyPlans.find(x => Number(x.id) === Number(withoutCards[0]?.study_plan_id));
    const defaultDuration = Number(firstPlan?.duration_months) || 6;
    const defaultStartDate = order.enrollment_date || new Date().toISOString().slice(0, 10);
    const defaultEndDate = addMonthsToDate(defaultStartDate, defaultDuration);

    openModal({
      title: `Сформувати картки слухачів (СКЗ) — наказ № ${order.order_number}`,
      primaryBtnText: 'СФОРМУВАТИ КАРТКИ',
      bodyHtml: `
        <div class="info-note">
          Буде сформовано карток слухачів у <b>students_pv</b>: <b>${withoutCards.length}</b> (у статусі «Навчається», без розподілу по групах — <code>group_code = NULL</code>).<br>
          Для категорій 1–4 (із підтвердженою пільгою <code>is_confirmed = true</code>) на денній формі за кошти фізичних та/або юридичних осіб автоматично створюються записи грантів у <b>grants_finances</b>.
        </div>
        <label class="field">Дата початку навчання *<input type="date" name="study_start_date" value="${escapeHtml(defaultStartDate)}"></label>
        <label class="field">Планова дата завершення навчання *<input type="date" name="planned_end_date" value="${escapeHtml(defaultEndDate)}"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const study_start_date = m.querySelector('[name="study_start_date"]').value;
        const planned_end_date = m.querySelector('[name="planned_end_date"]').value;
        if (!study_start_date || !planned_end_date) {
          m.querySelector('.error').textContent = 'Заповніть дату початку та планову дату завершення навчання.';
          return false;
        }

        let createdStudents = 0;
        let createdGrants = 0;
        for (const app of withoutCards) {
          const sp = studyPlans.find(x => Number(x.id) === Number(app.study_plan_id));
          const duration_months = Number(sp?.duration_months) || defaultDuration;

          const student = await insertRow('students_pv', {
            person_id: app.person_id,
            application_id: app.id,
            study_plan_id: app.study_plan_id,
            category_code: app.category_code,
            status: 'Навчається',
            group_code: null,
            study_form: app.study_form,
            funding_source: app.funding_source,
            duration_months,
            study_start_date,
            planned_end_date
          });
          createdStudents++;

          const catCode = Number(app.category_code);
          if (
            app.study_form === 'Денна' &&
            app.funding_source?.includes('фізичних') &&
            hasConfirmedGrantPrivilege(app.person_id, catCode)
          ) {
            const monthlyRate = 3000;
            const totalAmount = monthlyRate * duration_months;
            const aidEligible = catCode === 1 || catCode === 2;
            await insertRow('grants_finances', {
              student_id: student.id,
              grant_monthly_rate: monthlyRate,
              grant_total_amount: totalAmount,
              diia_status: 'Очікує сертифікат Дії',
              consumer_aid_eligible: aidEligible,
              consumer_aid_monthly: aidEligible ? 1000 : 0
            });
            createdGrants++;
          }
        }

        await updateRow('enrollment_orders', order.id, { cards_generated: true });
        await logAudit('enrollment_orders', 'GENERATE_SKZ', order.id, `Наказ №${order.order_number}: створено ${createdStudents} карток слухачів (group_code=NULL) та ${createdGrants} записів грантів.`);
        alert(`СКЗ виконано: створено ${createdStudents} карток слухачів (нерозподілений потік) та ${createdGrants} записів грантів.`);
        await loadData();
        draw();
      }
    });
  }

  function draw() {
    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const orphans = getOrphanOrderNumbers();
    const nodes = [titleEl];

    if (orphans.length > 0) {
      const warnBox = document.createElement('div');
      warnBox.className = 'warn-note';
      warnBox.style.margin = '4px 0';
      warnBox.innerHTML = `
        <b>Виявлено «завислі» заяви у статусі «До наказу», номер наказу яких відсутній у реєстрі наказів:</b>
        ${orphans.map(o => `
          <div style="margin-top:4px;display:flex;align-items:center;gap:8px;">
            <span>Наказ <b>№ ${escapeHtml(o.order_number)}</b> (заяв: ${o.count})</span>
            <button type="button" class="btn small btn-create-orphan-order" data-num="${escapeHtml(o.order_number)}">СТВОРИТИ НАКАЗ ПІД ЦЕЙ НОМЕР</button>
          </div>
        `).join('')}
      `;
      warnBox.querySelectorAll('.btn-create-orphan-order').forEach(btn => {
        btn.addEventListener('click', () => {
          const prefill = orphans.find(x => x.order_number === btn.dataset.num);
          openCreateOrderModal(prefill);
        });
      });
      nodes.push(warnBox);
    }

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'kep_vo_signed', label: 'КЕП ВО', render: r => statusBadge(r.kep_vo_signed) },
        { key: 'kep_rector_signed', label: 'КЕП Керівника', render: r => statusBadge(r.kep_rector_signed) },
        { key: 'cards_generated', label: 'СКЗ', render: r => statusBadge(r.cards_generated) },
        { key: 'order_number', label: 'Номер наказу' },
        { key: 'order_date', label: 'Дата наказу' },
        { key: 'enrollment_date', label: 'Дата зарахування' },
        { key: 'enrollment_wave', label: 'Хвиля' },
        { key: 'funding_source', label: 'Джерело фінансування' },
        { key: 'study_form', label: 'Форма' },
        { key: 'count', label: 'К-сть осіб', render: r => escapeHtml(getOrderApps(r).length) }
      ],
      rows: orders,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Створити наказ про зарахування', onClick: () => openCreateOrderModal() },
        { label: 'Редагувати / Переглянути склад наказу', min: 1, max: 1, onClick: ([o]) => openOrderDetailsModal(o) },
        { label: 'Накласти КЕП відповідальної особи (КЕП ВО)', min: 1, max: 1, onClick: ([o]) => {
          openKepModal(async signature => {
            await updateRow('enrollment_orders', o.id, { kep_vo_signed: true });
            await logAudit('enrollment_orders', 'KEP_VO_SIGN', o.id, `Підписано КЕП ВО. Провайдер: ${signature.provider}`, true);
            await loadData();
            draw();
          });
        }},
        { label: 'Накласти КЕП керівника та печатки ЗО', min: 1, max: 1, onClick: ([o]) => {
          openKepModal(async signature => {
            await updateRow('enrollment_orders', o.id, { kep_rector_signed: true });
            await logAudit('enrollment_orders', 'KEP_RECTOR_SIGN', o.id, `Підписано КЕП керівника. Провайдер: ${signature.provider}`, true);
            await loadData();
            draw();
          });
        }},
        { label: 'Друк наказу про зарахування (Форма № Н-1.03.1)', min: 1, max: 1, onClick: ([o]) => printOrderForm(o) },
        { label: 'Сформувати картки слухачів (СКЗ)', min: 1, max: 1, onClick: ([o]) => openGenerateCardsFromOrderModal(o) }
      ]
    });

    nodes.push(table);
    workspace.replaceChildren(...nodes);
  }

  await loadData();
  draw();
}
