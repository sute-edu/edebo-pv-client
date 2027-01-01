import { supabase, insertRow, updateRow, deleteRow } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal } from './ui-components.js';

const PLAN_STEPS = [
  'Формуються (Чернетки)',
  'Діючі (Затверджені КЕП)',
  'Заблоковані (Архівні)',
  'Усі програми'
];

const BASE_SUBJECTS = [
  'Українська мова',
  'Математика',
  'Історія України'
];

const ELECTIVE_SUBJECTS = [
  'Іноземна мова (Англійська)',
  'Іноземна мова (Німецька)',
  'Іноземна мова (Французька)',
  'Іноземна мова (Іспанська)',
  'Українська література',
  'Біологія',
  'Географія',
  'Фізика',
  'Хімія'
];

const ADAPTATION_COMPONENTS = [
  {
    key: 'ukrainian',
    label: 'Українознавчий компонент',
    defaultHours: 30,
    defaultDept: 'Кафедра українознавства / ПВ'
  },
  {
    key: 'psych',
    label: 'Психологічний компонент (підтримка та адаптація)',
    defaultHours: 24,
    defaultDept: 'Психологічна служба ДТЕУ'
  },
  {
    key: 'career',
    label: 'Профорієнтаційний компонент',
    defaultHours: 20,
    defaultDept: 'Центр кар’єри та вступу ДТЕУ'
  }
];

const DEFAULT_USER_NAME = 'Ісіков Ярослав Андрійович';
const MIN_HOURS_PER_SUBJECT = 90;
const MAX_GRANT_MONTHLY = 3000;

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

async function logAudit(actionType, recordId, newValue, kepUsed = false) {
  try {
    await insertRow('audit_logs', {
      module_name: 'study_plans',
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

function parseAdaptationMeta(plan) {
  let parsed = null;
  if (plan?.adaptation_components_json) {
    try {
      parsed = typeof plan.adaptation_components_json === 'string'
        ? JSON.parse(plan.adaptation_components_json)
        : plan.adaptation_components_json;
    } catch {
      parsed = null;
    }
  }
  return {
    ukrainian: {
      enabled: parsed?.ukrainian?.enabled ?? (Number(plan?.ukrainian_component_hours) > 0),
      hours: Number(parsed?.ukrainian?.hours ?? plan?.ukrainian_component_hours ?? 30),
      dept: parsed?.ukrainian?.dept ?? plan?.ukrainian_component_dept ?? ADAPTATION_COMPONENTS[0].defaultDept
    },
    psych: {
      enabled: parsed?.psych?.enabled ?? (Number(plan?.psych_support_hours) > 0),
      hours: Number(parsed?.psych?.hours ?? plan?.psych_support_hours ?? 24),
      dept: parsed?.psych?.dept ?? plan?.psych_support_dept ?? ADAPTATION_COMPONENTS[1].defaultDept
    },
    career: {
      enabled: parsed?.career?.enabled ?? (Number(plan?.career_guidance_hours) > 0),
      hours: Number(parsed?.career?.hours ?? plan?.career_guidance_hours ?? 20),
      dept: parsed?.career?.dept ?? plan?.career_guidance_dept ?? ADAPTATION_COMPONENTS[2].defaultDept
    }
  };
}

function getPlanStatus(plan) {
  if (plan.status) return plan.status;
  if (plan.is_blocked) return 'Заблокована';
  if (plan.is_approved) return 'Діюча';
  return 'Формується';
}

function auditStudyPlanGatekeeping(plan, planDisciplines) {
  const errors = [];
  const duration = Number(plan.duration_months || 0);
  if (![3, 4, 5, 6].includes(duration)) {
    errors.push(`Тривалість ОП має бути в межах 3–6 місяців (поточне значення: ${duration || '—'}).`);
  }

  const baseDiscs = planDisciplines.filter(d => d.is_required === true || BASE_SUBJECTS.includes(d.subject_name));
  for (const subj of BASE_SUBJECTS) {
    const found = baseDiscs.find(d => d.subject_name === subj);
    const hrs = Number(found?.hours_count || 0);
    if (!found || hrs < MIN_HOURS_PER_SUBJECT) {
      errors.push(`Обов’язковий предмет «${subj}» має містити щонайменше ${MIN_HOURS_PER_SUBJECT} ауд. год. (зараз: ${hrs} год.).`);
    }
  }

  const electiveDiscs = planDisciplines.filter(d => d.is_required === false && !BASE_SUBJECTS.includes(d.subject_name));
  if (electiveDiscs.length === 0) {
    errors.push('До ОП має бути включено щонайменше 1 вибірковий предмет (4-й предмет на вибір).');
  }
  for (const ed of electiveDiscs) {
    const hrs = Number(ed.hours_count || 0);
    if (hrs < MIN_HOURS_PER_SUBJECT) {
      errors.push(`Вибірковий предмет «${ed.subject_name}» має містити щонайменше ${MIN_HOURS_PER_SUBJECT} ауд. год. (зараз: ${hrs} год.).`);
    }
  }

  const adapt = parseAdaptationMeta(plan);
  for (const comp of ADAPTATION_COMPONENTS) {
    const item = adapt[comp.key];
    if (!item?.enabled || Number(item.hours || 0) <= 0) {
      errors.push(`Обов’язковий супровідний компонент «${comp.label}» не активований або не має годин (> 0).`);
    }
  }

  return errors;
}

/**
 * Підмодуль 1. «Освітні програми (3–6 міс.)» (#study-plans)
 */
export async function renderStudyPlansModule(workspace) {
  const pageTitle = 'Освітні програми (3–6 міс.)';

  let plans = [];
  let disciplines = [];
  let apps = [];
  let students = [];

  let activeStep = 3; // 0: Формуються, 1: Діючі, 2: Заблоковані, 3: Усі програми
  let hideInactive = false;
  let searchQuery = '';
  let statusNotice = '';

  async function loadData() {
    const [spRes, dData, aRes, sRes] = await Promise.all([
      supabase.from('study_plans').select('*').order('id', { ascending: false }),
      safeFetchTable('disciplines', 'id', true),
      supabase.from('applications').select('id, study_plan_id'),
      supabase.from('students_pv').select('id, study_plan_id')
    ]);
    if (spRes.error) throw spRes.error;
    plans = spRes.data || [];
    disciplines = dData;
    apps = aRes.data || [];
    students = sRes.data || [];
  }

  function getLinkedCounts(planId) {
    const appCount = apps.filter(a => Number(a.study_plan_id) === Number(planId)).length;
    const stuCount = students.filter(s => Number(s.study_plan_id) === Number(planId)).length;
    return { appCount, stuCount, total: appCount + stuCount };
  }

  function getPlanDisciplines(planId) {
    return disciplines.filter(d => Number(d.study_plan_id) === Number(planId));
  }

  function openPlanPassportModal(plan) {
    const st = getPlanStatus(plan);
    const linked = getLinkedCounts(plan.id);
    const discs = getPlanDisciplines(plan.id);
    const adapt = parseAdaptationMeta(plan);
    const errors = auditStudyPlanGatekeeping(plan, discs);

    const discRows = discs.map(d => `
      <tr>
        <td>${escapeHtml(d.subject_name || '—')}</td>
        <td style="text-align:center;">${d.is_required ? 'Обов’язковий (НМТ)' : 'Вибірковий (4-й)'}</td>
        <td style="text-align:center;"><b>${escapeHtml(d.hours_count || 0)}</b> год.</td>
        <td>${escapeHtml(d.teacher_dept || '—')}</td>
        <td>${escapeHtml(d.moodle_course_code || '—')}</td>
      </tr>`).join('') || '<tr><td colspan="5">Дисципліни ще не додано</td></tr>';

    const adaptRows = ADAPTATION_COMPONENTS.map(c => {
      const item = adapt[c.key];
      return `
        <tr>
          <td>${statusBadge(item.enabled)}<b>${escapeHtml(c.label)}</b></td>
          <td style="text-align:center;">${item.enabled ? `${escapeHtml(item.hours)} год.` : '—'}</td>
          <td>${escapeHtml(item.dept || '—')}</td>
        </tr>`;
    }).join('');

    openModal({
      title: `Паспорт освітньої програми (ID: ${plan.id}) — ${plan.plan_name}`,
      primaryBtnText: 'ЗАКРИТИ',
      wide: true,
      bodyHtml: `
        <div class="card-section">
          <div class="card-section-title">1. Основні реквізити та статус</div>
          <div class="card-section-body">
            <table class="kv-table">
              <tr><th>Назва ОП</th><td><b>${escapeHtml(plan.plan_name)}</b></td></tr>
              <tr><th>Статус / Затвердження КЕП</th><td>${statusBadge(st === 'Діюча')}<b>${escapeHtml(st)}</b> ${plan.approved_at ? `(затв. ${escapeHtml(formatDateUA(plan.approved_at))})` : ''}</td></tr>
              <tr><th>Строк / Форма</th><td>${escapeHtml(plan.duration_months || '—')} міс. / ${escapeHtml(plan.study_form || '—')}</td></tr>
              <tr><th>Вартість навчання</th><td><b>${escapeHtml(formatMoney(plan.monthly_tuition_fee ?? plan.monthly_cost ?? 3000))} грн/міс.</b></td></tr>
              <tr><th>Рішення Вченої ради / Наказ</th><td>${escapeHtml(plan.approved_order_info || '—')}</td></tr>
              <tr><th>Контингент (заяв / слухачів)</th><td>Заяв: <b>${linked.appCount}</b> | Слухачів: <b>${linked.stuCount}</b></td></tr>
            </table>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">2. Аудит відповідності Постанові КМУ № 1628</div>
          <div class="card-section-body">
            ${errors.length === 0
              ? '<div class="info-note" style="margin:0;">✓ Усі 4 нормативні вимоги Постанови № 1628 виконано.</div>'
              : `<div class="warn-note" style="margin:0;color:#b71c1c;"><b>Виявлено невідповідності:</b><br>${errors.map(e => `• ${escapeHtml(e)}`).join('<br>')}</div>`}
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">3. Навчальні дисципліни ОП (${discs.length})</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th>Предмет</th><th>Тип</th><th>Обсяг</th><th>Кафедра / Викладач</th><th>Код Moodle</th></tr></thead>
              <tbody>${discRows}</tbody>
            </table>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">4. Обов’язкові супровідні компоненти</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th>Компонент</th><th>Обсяг</th><th>Відповідальний підрозділ</th></tr></thead>
              <tbody>${adaptRows}</tbody>
            </table>
          </div>
        </div>
      `
    });
  }

  function openPlanConstructorModal(existingPlan = null, options = {}) {
    const isCopy = Boolean(options.isCopy);
    const basePlan = existingPlan || {};
    const existingDiscs = existingPlan ? getPlanDisciplines(existingPlan.id) : [];
    const adapt = parseAdaptationMeta(basePlan);

    const titleText = isCopy
      ? `Копіювання ОП — ${basePlan.plan_name || ''}`
      : existingPlan
        ? `Редагувати ОП (ID: ${existingPlan.id})`
        : 'Конструктор освітньої програми ПВ';

    const nameValue = isCopy
      ? `${basePlan.plan_name || 'Освітня програма'} (Копія)`
      : (basePlan.plan_name || '');

    const durationVal = Number(basePlan.duration_months || 6);
    const formVal = basePlan.study_form || 'Денна';
    const feeVal = Number(basePlan.monthly_tuition_fee ?? basePlan.monthly_cost ?? 3000);
    const orderInfoVal = isCopy ? '' : (basePlan.approved_order_info || '');

    const baseRowsHtml = BASE_SUBJECTS.map(subj => {
      const found = existingDiscs.find(d => d.subject_name === subj);
      const hrs = Number(found?.hours_count ?? 120);
      const dept = found?.teacher_dept || '';
      const moodle = found?.moodle_course_code || '';
      const isBad = hrs < MIN_HOURS_PER_SUBJECT;
      return `
        <tr class="base-subj-row" data-subj="${escapeHtml(subj)}" style="${isBad ? 'background:#ffebee;' : ''}">
          <td><b>${escapeHtml(subj)}</b></td>
          <td><input type="number" min="0" step="1" class="base-hrs" value="${hrs}" style="width:74px;padding:2px 4px;"></td>
          <td><input type="text" class="base-dept" value="${escapeHtml(dept)}" placeholder="Кафедра / викладач" style="width:100%;padding:2px 4px;"></td>
          <td><input type="text" class="base-moodle" value="${escapeHtml(moodle)}" placeholder="MOODLE-..." style="width:100%;padding:2px 4px;"></td>
        </tr>`;
    }).join('');

    const electiveRowsHtml = ELECTIVE_SUBJECTS.map(subj => {
      const found = existingDiscs.find(d => d.subject_name === subj);
      const checked = Boolean(found);
      const hrs = Number(found?.hours_count ?? 90);
      const dept = found?.teacher_dept || '';
      const isBad = checked && hrs < MIN_HOURS_PER_SUBJECT;
      return `
        <tr class="elec-subj-row" data-subj="${escapeHtml(subj)}" style="${isBad ? 'background:#ffebee;' : ''}">
          <td style="text-align:center;"><input type="checkbox" class="elec-chk" ${checked ? 'checked' : ''}></td>
          <td>${escapeHtml(subj)}</td>
          <td><input type="number" min="0" step="1" class="elec-hrs" value="${hrs}" ${checked ? '' : 'disabled'} style="width:74px;padding:2px 4px;"></td>
          <td><input type="text" class="elec-dept" value="${escapeHtml(dept)}" ${checked ? '' : 'disabled'} placeholder="Кафедра / викладач" style="width:100%;padding:2px 4px;"></td>
        </tr>`;
    }).join('');

    const adaptRowsHtml = ADAPTATION_COMPONENTS.map(c => {
      const item = adapt[c.key];
      return `
        <tr class="adapt-row" data-key="${c.key}">
          <td style="text-align:center;"><input type="checkbox" class="adapt-chk" ${item.enabled ? 'checked' : ''}></td>
          <td><b>${escapeHtml(c.label)}</b></td>
          <td><input type="number" min="0" step="1" class="adapt-hrs" value="${Number(item.hours || c.defaultHours)}" ${item.enabled ? '' : 'disabled'} style="width:74px;padding:2px 4px;"></td>
          <td><input type="text" class="adapt-dept" value="${escapeHtml(item.dept || c.defaultDept)}" ${item.enabled ? '' : 'disabled'} style="width:100%;padding:2px 4px;"></td>
        </tr>`;
    }).join('');

    const modal = openModal({
      title: titleText,
      primaryBtnText: 'ЗБЕРЕГТИ ЧЕРНЕТКУ',
      wide: true,
      bodyHtml: `
        <div class="card-section">
          <div class="card-section-title">1. Основні параметри та фінансова прив'язка</div>
          <div class="card-section-body form-grid">
            <label class="field">Назва освітньої програми *
              <input name="plan_name" value="${escapeHtml(nameValue)}" placeholder="Освітня програма ПВ «Відкритий шлях» (Денна, 6 міс.)">
            </label>
            <label class="field">Тривалість програми (місяців) *
              <select name="duration_months">
                <option value="3" ${durationVal === 3 ? 'selected' : ''}>3 міс.</option>
                <option value="4" ${durationVal === 4 ? 'selected' : ''}>4 міс.</option>
                <option value="5" ${durationVal === 5 ? 'selected' : ''}>5 міс.</option>
                <option value="6" ${durationVal === 6 ? 'selected' : ''}>6 міс.</option>
              </select>
            </label>
            <label class="field">Форма підготовки *
              <select name="study_form">
                <option value="Денна" ${formVal === 'Денна' ? 'selected' : ''}>Денна</option>
                <option value="Дистанційна" ${formVal === 'Дистанційна' ? 'selected' : ''}>Дистанційна</option>
              </select>
            </label>
            <label class="field">Планова місячна вартість навчання (грн/міс.) *
              <input type="number" step="0.01" min="0" name="monthly_tuition_fee" value="${escapeHtml(feeVal.toFixed(2))}">
            </label>
            <label class="field" style="grid-column:1 / -1;">Реквізити рішення Вченої ради ЗВО
              <input name="approved_order_info" value="${escapeHtml(orderInfoVal)}" placeholder="Протокол Вченої ради ДТЕУ № ... від ...">
            </label>
          </div>
          <div class="info-note" style="margin:0;">Ліміт державного гранту за Постановою № 1628: до <b>${formatMoney(MAX_GRANT_MONTHLY)} грн/міс.</b></div>
        </div>

        <div class="card-section">
          <div class="card-section-title">2. Обов’язкові базові предмети НМТ (суворо ≥ 90 ауд. год. на кожен)</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th>Предмет</th><th style="width:92px;">Ауд. год.</th><th>Викладач / Кафедра</th><th style="width:130px;">Код Moodle</th></tr></thead>
              <tbody>${baseRowsHtml}</tbody>
            </table>
          </div>
        </div>

        <div class="card-section">
          <div class="card-section-title">3. Пул вибіркових дисциплін (4-й предмет на вибір, кожна увімкнена ≥ 90 ауд. год.)</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th style="width:42px;">Вкл.</th><th>Предмет</th><th style="width:92px;">Ауд. год.</th><th>Викладач / Кафедра</th></tr></thead>
              <tbody>${electiveRowsHtml}</tbody>
            </table>
          </div>
        </div>

        <div class="card-section">
          <div class="card-section-title">4. Чек-лист обов’язкових супровідних компонентів (Постанова № 1628)</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th style="width:42px;">Вкл.</th><th>Компонент</th><th style="width:92px;">Год.</th><th>Відповідальний підрозділ</th></tr></thead>
              <tbody>${adaptRowsHtml}</tbody>
            </table>
          </div>
        </div>
        <p class="error" id="plan-form-error"></p>
      `,
      async onPrimaryClick(m) {
        const errEl = m.querySelector('#plan-form-error');
        const plan_name = m.querySelector('[name="plan_name"]').value.trim();
        const duration_months = Number(m.querySelector('[name="duration_months"]').value);
        const study_form = m.querySelector('[name="study_form"]').value;
        const monthly_tuition_fee = Number(m.querySelector('[name="monthly_tuition_fee"]').value) || 0;
        const approved_order_info = m.querySelector('[name="approved_order_info"]').value.trim() || null;

        if (!plan_name) {
          errEl.textContent = 'Вкажіть назву освітньої програми.';
          return false;
        }
        if (![3, 4, 5, 6].includes(duration_months)) {
          errEl.textContent = 'Тривалість ОП має бути 3, 4, 5 або 6 місяців.';
          return false;
        }

        const baseItems = [];
        for (const tr of m.querySelectorAll('.base-subj-row')) {
          const subject_name = tr.dataset.subj;
          const hours_count = Number(tr.querySelector('.base-hrs').value) || 0;
          const teacher_dept = tr.querySelector('.base-dept').value.trim() || null;
          const moodle_course_code = tr.querySelector('.base-moodle').value.trim() || null;
          if (hours_count < MIN_HOURS_PER_SUBJECT) {
            errEl.textContent = `Мінімум ${MIN_HOURS_PER_SUBJECT} ауд. год. за п. 19 Постанови № 1628 для «${subject_name}».`;
            return false;
          }
          baseItems.push({ subject_name, is_required: true, hours_count, teacher_dept, moodle_course_code });
        }

        const elecItems = [];
        for (const tr of m.querySelectorAll('.elec-subj-row')) {
          const chk = tr.querySelector('.elec-chk');
          if (!chk?.checked) continue;
          const subject_name = tr.dataset.subj;
          const hours_count = Number(tr.querySelector('.elec-hrs').value) || 0;
          const teacher_dept = tr.querySelector('.elec-dept').value.trim() || null;
          if (hours_count < MIN_HOURS_PER_SUBJECT) {
            errEl.textContent = `Вибірковий предмет «${subject_name}» має містити щонайменше ${MIN_HOURS_PER_SUBJECT} ауд. год.`;
            return false;
          }
          elecItems.push({ subject_name, is_required: false, hours_count, teacher_dept, moodle_course_code: null });
        }
        if (elecItems.length === 0) {
          errEl.textContent = 'Оберіть принаймні один вибірковий предмет (4-й предмет на вибір).';
          return false;
        }

        const adaptObj = {};
        for (const tr of m.querySelectorAll('.adapt-row')) {
          const key = tr.dataset.key;
          const enabled = tr.querySelector('.adapt-chk').checked;
          const hours = Number(tr.querySelector('.adapt-hrs').value) || 0;
          const dept = tr.querySelector('.adapt-dept').value.trim() || '';
          if (!enabled || hours <= 0) {
            errEl.textContent = `Усі 3 обов’язкові супровідні компоненти мають бути увімкнені з обсягом > 0 год.`;
            return false;
          }
          adaptObj[key] = { enabled, hours, dept };
        }

        const payload = {
          plan_name,
          duration_months,
          study_form,
          monthly_tuition_fee,
          monthly_cost: monthly_tuition_fee,
          approved_order_info,
          status: 'Формується',
          is_approved: false,
          is_blocked: false,
          ukrainian_component_hours: adaptObj.ukrainian.hours,
          ukrainian_component_dept: adaptObj.ukrainian.dept,
          psych_support_hours: adaptObj.psych.hours,
          psych_support_dept: adaptObj.psych.dept,
          career_guidance_hours: adaptObj.career.hours,
          career_guidance_dept: adaptObj.career.dept,
          adaptation_components_json: JSON.stringify(adaptObj)
        };

        let targetPlanId;
        if (existingPlan && !isCopy) {
          await updateRow('study_plans', existingPlan.id, payload);
          targetPlanId = existingPlan.id;
          await logAudit('UPDATE_STUDY_PLAN', targetPlanId, `Оновлено чернетку ОП: ${plan_name}`);
        } else {
          const created = await insertRow('study_plans', payload);
          targetPlanId = created.id;
          await logAudit(
            isCopy ? 'COPY_STUDY_PLAN' : 'CREATE_STUDY_PLAN',
            targetPlanId,
            `${isCopy ? 'Скопійовано' : 'Створено'} ОП: ${plan_name}`
          );
        }

        const oldDiscs = getPlanDisciplines(targetPlanId);
        for (const od of oldDiscs) {
          await deleteRow('disciplines', od.id);
        }
        for (const item of [...baseItems, ...elecItems]) {
          await insertRow('disciplines', {
            study_plan_id: targetPlanId,
            subject_name: item.subject_name,
            is_required: item.is_required,
            hours_count: item.hours_count,
            teacher_dept: item.teacher_dept,
            moodle_course_code: item.moodle_course_code
          });
        }

        statusNotice = `Збережено чернетку ОП «${plan_name}» (${baseItems.length + elecItems.length} дисциплін).`;
        await loadData();
        draw();
      }
    });

    modal.querySelectorAll('.base-hrs').forEach(inp => {
      inp.addEventListener('input', () => {
        const tr = inp.closest('tr');
        tr.style.background = (Number(inp.value) || 0) < MIN_HOURS_PER_SUBJECT ? '#ffebee' : '';
      });
    });

    modal.querySelectorAll('.elec-subj-row').forEach(tr => {
      const chk = tr.querySelector('.elec-chk');
      const hrs = tr.querySelector('.elec-hrs');
      const dept = tr.querySelector('.elec-dept');
      const syncRow = () => {
        hrs.disabled = !chk.checked;
        dept.disabled = !chk.checked;
        tr.style.background = (chk.checked && (Number(hrs.value) || 0) < MIN_HOURS_PER_SUBJECT) ? '#ffebee' : '';
      };
      chk.addEventListener('change', syncRow);
      hrs.addEventListener('input', syncRow);
    });

    modal.querySelectorAll('.adapt-row').forEach(tr => {
      const chk = tr.querySelector('.adapt-chk');
      const hrs = tr.querySelector('.adapt-hrs');
      const dept = tr.querySelector('.adapt-dept');
      chk.addEventListener('change', () => {
        hrs.disabled = !chk.checked;
        dept.disabled = !chk.checked;
      });
    });
  }

  function tryEditPlan(plan) {
    const st = getPlanStatus(plan);
    const linked = getLinkedCounts(plan.id);
    if (st !== 'Формується' || linked.total > 0) {
      openModal({
        title: 'Редагування заблоковано (п. 1.7.1 ЄДЕБО)',
        primaryBtnText: 'СТВОРИТИ ЯК КОПІЮ',
        bodyHtml: `
          <div class="warn-note" style="color:#b71c1c;">
            Відповідно до п. 1.7.1 Керівництва ЄДЕБО редагування освітньої програми заблоковано, оскільки вона затверджена або до неї вже прив’язано контингент (заяв: <b>${linked.appCount}</b>, слухачів: <b>${linked.stuCount}</b>). Використайте дію «Створити як копію».
          </div>
        `,
        onPrimaryClick() {
          openPlanConstructorModal(plan, { isCopy: true });
        }
      });
      return;
    }
    openPlanConstructorModal(plan);
  }

  function openVerifyAndApproveModal(plan) {
    const discs = getPlanDisciplines(plan.id);
    const errors = auditStudyPlanGatekeeping(plan, discs);

    if (errors.length > 0) {
      openModal({
        title: `Аудит ОП «${plan.plan_name}» — невідповідності`,
        primaryBtnText: 'ЗАКРИТИ',
        bodyHtml: `
          <div class="warn-note" style="color:#b71c1c;">
            <b>Програму не можна затвердити КЕП до усунення зауважень:</b><br>
            ${errors.map(e => `• ${escapeHtml(e)}`).join('<br>')}
          </div>
        `
      });
      return;
    }

    openModal({
      title: `Перевірку пройдено — ${plan.plan_name}`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА ЗАТВЕРДИТИ',
      bodyHtml: `
        <div class="info-note">
          ✓ Усі 4 вимоги Постанови КМУ № 1628 виконано (строк 3–6 міс., базові та вибіркові предмети ≥ 90 ауд. год., усі 3 супровідні компоненти).
        </div>
        <label class="field">Реквізити рішення Вченої ради / Наказу *
          <input name="approved_order_info" value="${escapeHtml(plan.approved_order_info || '')}" placeholder="Протокол Вченої ради ДТЕУ № ...">
        </label>
        <p class="error"></p>
      `,
      onPrimaryClick(m) {
        const orderInfo = m.querySelector('[name="approved_order_info"]').value.trim();
        if (!orderInfo) {
          m.querySelector('.error').textContent = 'Вкажіть реквізити рішення Вченої ради або наказу.';
          return false;
        }
        openKepModal(async signature => {
          const today = new Date().toISOString().slice(0, 10);
          await updateRow('study_plans', plan.id, {
            status: 'Діюча',
            is_approved: true,
            is_blocked: false,
            approved_order_info: orderInfo,
            approved_at: today
          });
          await logAudit('APPROVE_STUDY_PLAN_KEP', plan.id, `Затверджено ОП «${plan.plan_name}» (${orderInfo}). КЕП: ${signature.provider}`, true);
          statusNotice = `ОП «${plan.plan_name}» затверджено та переведено у статус «Діюча».`;
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  async function blockPlans(selected) {
    for (const p of selected) {
      await updateRow('study_plans', p.id, {
        status: 'Заблокована',
        is_approved: false,
        is_blocked: true
      });
      await logAudit('BLOCK_STUDY_PLAN', p.id, `Переведено ОП «${p.plan_name}» в архів (Заблокована)`);
    }
    statusNotice = `Заблоковано ОП: ${selected.length}.`;
    await loadData();
    draw();
  }

  function printStudyPlanDocument(plan) {
    const discs = getPlanDisciplines(plan.id);
    const baseDiscs = discs.filter(d => d.is_required === true || BASE_SUBJECTS.includes(d.subject_name));
    const elecDiscs = discs.filter(d => d.is_required === false && !BASE_SUBJECTS.includes(d.subject_name));
    const adapt = parseAdaptationMeta(plan);

    const baseSum = baseDiscs.reduce((acc, d) => acc + (Number(d.hours_count) || 0), 0);
    const elecSum = elecDiscs.reduce((acc, d) => acc + (Number(d.hours_count) || 0), 0);
    const adaptSum = ADAPTATION_COMPONENTS.reduce((acc, c) => acc + (adapt[c.key].enabled ? Number(adapt[c.key].hours || 0) : 0), 0);

    const baseRows = baseDiscs.map((d, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td>${escapeHtml(d.subject_name)}</td>
        <td style="text-align:center;"><b>${escapeHtml(d.hours_count)}</b></td>
        <td>${escapeHtml(d.teacher_dept || '—')}</td>
        <td>${escapeHtml(d.moodle_course_code || '—')}</td>
      </tr>`).join('') || '<tr><td colspan="5" style="text-align:center;">—</td></tr>';

    const elecRows = elecDiscs.map((d, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td>${escapeHtml(d.subject_name)}</td>
        <td style="text-align:center;"><b>${escapeHtml(d.hours_count)}</b></td>
        <td>${escapeHtml(d.teacher_dept || '—')}</td>
      </tr>`).join('') || '<tr><td colspan="4" style="text-align:center;">—</td></tr>';

    const adaptRows = ADAPTATION_COMPONENTS.map((c, idx) => {
      const item = adapt[c.key];
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(c.label)}</td>
          <td style="text-align:center;">${item.enabled ? `<b>${escapeHtml(item.hours)}</b>` : '—'}</td>
          <td>${escapeHtml(item.dept || '—')}</td>
        </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Навчальний план — ${escapeHtml(plan.plan_name)}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm 15mm 15mm 20mm; }
    body { font-family: "Times New Roman", serif; font-size: 11pt; color: #000; margin: 0; padding: 0; background: #fff; line-height: 1.35; }
    .page { width: 210mm; margin: 0 auto; padding: 15mm 15mm 15mm 20mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 12px; }
    h2 { text-align: center; text-transform: uppercase; font-size: 13pt; margin: 10px 0; }
    h3 { font-size: 11pt; margin: 12px 0 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 9.8pt; margin-bottom: 8px; }
    th, td { border: 1px solid #000; padding: 4px 6px; }
    th { background: #f2f2f2; text-align: center; }
    .signs { margin-top: 28px; display: flex; justify-content: space-between; font-size: 10.5pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Навчальний план підготовчого відділення</h2>
    <p><b>Освітня програма:</b> ${escapeHtml(plan.plan_name)} &nbsp;|&nbsp; <b>Строк:</b> ${escapeHtml(plan.duration_months || '—')} міс. &nbsp;|&nbsp; <b>Форма:</b> ${escapeHtml(plan.study_form || '—')} &nbsp;|&nbsp; <b>Вартість:</b> ${escapeHtml(formatMoney(plan.monthly_tuition_fee ?? plan.monthly_cost ?? 3000))} грн/міс.</p>
    <p><b>Підстава затвердження:</b> ${escapeHtml(plan.approved_order_info || 'Проєкт / на розгляді')}</p>

    <h3>I. Обов’язкові базові навчальні предмети (НМТ) — разом: ${baseSum} год.</h3>
    <table>
      <thead><tr><th>№</th><th>Дисципліна</th><th>Ауд. год.</th><th>Кафедра / Викладач</th><th>Код Moodle</th></tr></thead>
      <tbody>${baseRows}</tbody>
    </table>

    <h3>II. Навчальні предмети на вибір (4-й предмет) — разом: ${elecSum} год.</h3>
    <table>
      <thead><tr><th>№</th><th>Дисципліна</th><th>Ауд. год.</th><th>Кафедра / Викладач</th></tr></thead>
      <tbody>${elecRows}</tbody>
    </table>

    <h3>III. Обов’язкові адаптаційні та супровідні компоненти (Постанова КМУ № 1628) — разом: ${adaptSum} год.</h3>
    <table>
      <thead><tr><th>№</th><th>Компонент</th><th>Год.</th><th>Відповідальний підрозділ</th></tr></thead>
      <tbody>${adaptRows}</tbody>
    </table>

    <p><b>Загальний баланс годин за планом:</b> ${baseSum + elecSum + adaptSum} год.</p>
    <div class="signs">
      <div>Завідувач підготовчого відділення ______________ / ________________ /</div>
      <div>Старший куратор ПВ ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(`Навчальний_план_${plan.id}`, html, `Навчальний_план_ПВ_${plan.id}`);
  }

  function draw() {
    const q = searchQuery.trim().toLowerCase();
    const enriched = plans.map(p => {
      const st = getPlanStatus(p);
      const discs = getPlanDisciplines(p.id);
      const linked = getLinkedCounts(p.id);
      const baseHours = discs
        .filter(d => d.is_required === true || BASE_SUBJECTS.includes(d.subject_name))
        .reduce((acc, d) => acc + (Number(d.hours_count) || 0), 0);
      const electiveCount = discs.filter(d => d.is_required === false && !BASE_SUBJECTS.includes(d.subject_name)).length;
      return {
        ...p,
        _status: st,
        _linked: linked,
        _baseHours: baseHours,
        _electiveCount: electiveCount,
        active: st === 'Діюча'
      };
    });

    const filteredBySearch = enriched.filter(p => {
      if (!q) return true;
      return `${p.id} ${p.plan_name} ${p.study_form || ''} ${p._status}`.toLowerCase().includes(q);
    });

    const steps = PLAN_STEPS.map((label, i) => ({
      label,
      count: i === 0 ? filteredBySearch.filter(p => p._status === 'Формується').length
        : i === 1 ? filteredBySearch.filter(p => p._status === 'Діюча').length
        : i === 2 ? filteredBySearch.filter(p => p._status === 'Заблокована').length
        : filteredBySearch.length
    }));

    const rows = activeStep === 0 ? filteredBySearch.filter(p => p._status === 'Формується')
      : activeStep === 1 ? filteredBySearch.filter(p => p._status === 'Діюча')
      : activeStep === 2 ? filteredBySearch.filter(p => p._status === 'Заблокована')
      : filteredBySearch;

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => {
      activeStep = i;
      hideInactive = i !== 3;
      draw();
    });

    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.innerHTML = `
      <div class="sg-filters">
        <input type="text" id="sp-search" placeholder="Пошук за назвою ОП, формою або статусом..." value="${escapeHtml(searchQuery)}">
        <button type="button" class="btn small" id="btn-sp-create">+ СТВОРИТИ ОСВІТНЮ ПРОГРАМУ</button>
        ${statusNotice ? `<span class="badge-valid" style="font-size:11px;">${escapeHtml(statusNotice)}</span>` : ''}
      </div>
    `;

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID', render: r =>
          `<button type="button" class="person-link btn-open-plan" data-plan-id="${escapeHtml(r.id)}">${escapeHtml(r.id)}</button>` },
        { key: 'active', label: 'Стан', render: r => statusBadge(r._status === 'Діюча') },
        { key: 'plan_name', label: 'Назва освітньої програми' },
        { key: 'duration_months', label: 'Строк (міс.)', render: r => escapeHtml(r.duration_months || '—') },
        { key: 'study_form', label: 'Форма підготовки', render: r => escapeHtml(r.study_form || '—') },
        { key: 'monthly_tuition_fee', label: 'Вартість (грн/міс.)', render: r =>
          escapeHtml(formatMoney(r.monthly_tuition_fee ?? r.monthly_cost ?? 3000)) },
        { key: '_baseHours', label: 'Аудиторні предмети (90+ год.)', render: r =>
          `3 об. + ${r._electiveCount} виб. (${r._baseHours} год.)` },
        { key: '_linked', label: 'Контингент (заяв / слухачів)', render: r =>
          `${r._linked.appCount} / ${r._linked.stuCount}${r._linked.total > 0 ? ' <span class="badge-pending">[Блоковано]</span>' : ''}` },
        { key: '_status', label: 'Статус ОП', render: r => escapeHtml(r._status) }
      ],
      rows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Створити освітню програму', min: 0, onClick: () => openPlanConstructorModal() },
        { label: 'Переглянути паспорт ОП та навчальний план', min: 1, max: 1, onClick: ([r]) => openPlanPassportModal(r) },
        { label: 'Редагувати ОП', min: 1, max: 1, onClick: ([r]) => tryEditPlan(r) },
        { label: 'Створити як копію (на нову хвилю / форму)', min: 1, max: 1, onClick: ([r]) => openPlanConstructorModal(r, { isCopy: true }) },
        { label: 'Перевірити та затвердити ОП (КЕП)', min: 1, max: 1, onClick: ([r]) => openVerifyAndApproveModal(r) },
        { label: 'Заблокувати / Перевести в архів', min: 1, onClick: sel => blockPlans(sel) },
        { label: 'Друк «Навчального плану підготовчого відділення» (А4)', min: 1, max: 1, onClick: ([r]) => printStudyPlanDocument(r) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, toolbar, table);

    workspace.querySelectorAll('.btn-open-plan').forEach(btn => {
      btn.addEventListener('click', e => {
        e.preventDefault();
        const plan = enriched.find(x => String(x.id) === btn.dataset.planId);
        if (plan) openPlanPassportModal(plan);
      });
    });

    const searchInp = toolbar.querySelector('#sp-search');
    searchInp.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = searchInp.selectionStart;
      draw();
      const next = workspace.querySelector('#sp-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });

    toolbar.querySelector('#btn-sp-create').addEventListener('click', () => openPlanConstructorModal());
  }

  await loadData();
  draw();
}

/**
 * Базовий експорт для маршруту #disciplines (буде деталізовано наступним кроком).
 */
export async function renderDisciplinesModule(workspace) {
  const discs = await safeFetchTable('disciplines', 'id', true);
  workspace.innerHTML = `
    <h2 class="page-title">Навчальні дисципліни (90+ год)</h2>
    <div class="info-note" style="margin:6px 0;">
      У реєстрі дисциплін: <b>${discs.length}</b> записів. Повний модуль керування дисциплінами буде підключено наступним кроком.
    </div>
  `;
}
