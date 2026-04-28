import express from 'express';
const router = express.Router();

const TABLE = 'incident';

async function snFetch(req, path, options = {}) {
  const instanceUrl = req.headers['x-sn-instance'];
  const username = req.headers['x-sn-user'];
  const password = req.headers['x-sn-pass'];

  if (!instanceUrl || !username || !password) {
    const err = new Error('ServiceNow credentials missing. Please configure them in Settings.');
    err.status = 401;
    throw err;
  }

  const auth = Buffer.from(`${username}:${password}`).toString('base64');
  const url = `${instanceUrl}/api/now/table/${TABLE}${path}`;

  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers || {}),
    },
  });

  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { error: text }; }

  if (!res.ok) {
    const msg = data?.error?.message || data?.error || `ServiceNow error ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }

  return data;
}

router.get('/', async (req, res, next) => {
  try {
    const { limit = 20, offset = 0, state } = req.query;
    const sysparm_limit = Math.min(parseInt(limit, 10), 100);
    const sysparm_offset = parseInt(offset, 10);

    let query = `sysparm_limit=${sysparm_limit}&sysparm_offset=${sysparm_offset}`;
    query += '&sysparm_fields=sys_id,number,short_description,state,priority,assigned_to,opened_at,sys_updated_on';
    if (state) query += `&sysparm_query=state=${state}`;

    const data = await snFetch(req, `?${query}`);
    res.json({
      success: true,
      total: data.result?.length ?? 0,
      incidents: data.result ?? [],
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const data = await snFetch(req, `/${req.params.id}`);
    if (!data.result) return res.status(404).json({ error: 'Incident not found' });
    res.json({ success: true, incident: data.result });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { short_description, description, urgency = '3', impact = '3', caller_id, assignment_group } = req.body;

    if (!short_description || short_description.trim() === '') {
      return res.status(400).json({ error: 'short_description is required' });
    }

    const payload = {
      short_description: short_description.trim(),
      description: description?.trim() || '',
      urgency,
      impact,
      ...(caller_id && { caller_id }),
      ...(assignment_group && { assignment_group }),
    };

    const data = await snFetch(req, '', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    res.status(201).json({ success: true, incident: data.result });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    if (!Object.keys(req.body).length) {
      return res.status(400).json({ error: 'Request body must contain at least one field to update' });
    }

    const data = await snFetch(req, `/${req.params.id}`, {
      method: 'PATCH',
      body: JSON.stringify(req.body),
    });

    res.json({ success: true, incident: data.result });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await snFetch(req, `/${req.params.id}`, { method: 'DELETE' });
    res.json({ success: true, message: `Incident ${req.params.id} deleted` });
  } catch (err) {
    next(err);
  }
});

router.get('/config/check', async (req, res, next) => {
  try {
    await snFetch(req, '?sysparm_limit=1&sysparm_fields=sys_id');
    res.json({ success: true, message: 'Connected' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

export default router;
