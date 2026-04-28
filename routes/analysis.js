import express from 'express';
const router = express.Router();

async function snFetch(req, table, query = '') {
  const instanceUrl = req.headers['x-sn-instance'];
  const username = req.headers['x-sn-user'];
  const password = req.headers['x-sn-pass'];

  if (!instanceUrl || !username || !password) {
    const err = new Error('ServiceNow credentials missing. Please configure them in Settings.');
    err.status = 401;
    throw err;
  }

  const auth = Buffer.from(`${username}:${password}`).toString('base64');
  const url = `${instanceUrl}/api/now/table/${table}?${query}`;
  
  const res = await fetch(url, {
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`ServiceNow error: ${res.status} - ${text}`);
  }

  const data = await res.json();
  return data.result || [];
}

router.get('/conflicts', async (req, res, next) => {
  try {
    const query = 'sysparm_query=active=true^ORDERBYcollection';
    
    const [businessRules, uiPolicies, clientScripts, scriptIncludes] = await Promise.all([
      snFetch(req, 'sys_script', `${query}&sysparm_fields=sys_id,name,collection,order,when,action_insert,action_update,action_delete,condition,script`),
      snFetch(req, 'sys_ui_policy', `${query}&sysparm_fields=sys_id,short_description,table,order,conditions,script_true,script_false`),
      snFetch(req, 'sys_script_client', `${query}&sysparm_fields=sys_id,name,table,order,type,view,script`),
      snFetch(req, 'sys_script_include', `active=true^sysparm_fields=sys_id,name,script,api_name,access`),
    ]);

    const conflicts = [];
    
    const groupByTable = (items, tableField) => {
      return items.reduce((acc, item) => {
        const table = item[tableField] || 'global';
        if (!acc[table]) acc[table] = [];
        acc[table].push(item);
        return acc;
      }, {});
    };

    const brByTable = groupByTable(businessRules, 'collection');
    const upByTable = groupByTable(uiPolicies, 'table');
    const csByTable = groupByTable(clientScripts, 'table');

    Object.keys(brByTable).forEach(table => {
      const rules = brByTable[table];
      const orderMap = {};
      
      rules.forEach(rule => {
        const key = `${rule.when}_${rule.order}`;
        if (!orderMap[key]) orderMap[key] = [];
        orderMap[key].push(rule);
      });

      Object.keys(orderMap).forEach(key => {
        if (orderMap[key].length > 1) {
          conflicts.push({
            type: 'Constraint Conflict',
            severity: 'High',
            table,
            description: `Multiple Business Rules (${orderMap[key].length}) running "${key.split('_')[0]}" with same order (${key.split('_')[1]}).`,
            items: orderMap[key].map(r => r.name)
          });
        }
      });
    });

    Object.keys(upByTable).forEach(table => {
      const policies = upByTable[table];
      if (policies.length > 5) {
        conflicts.push({
          type: 'Potential Performance Issue',
          severity: 'Medium',
          table,
          description: `Large number of UI Policies (${policies.length}).`,
          items: policies.map(p => p.short_description || p.sys_id)
        });
      }
    });

    Object.keys(csByTable).forEach(table => {
      const scripts = csByTable[table];
      const onChangeScripts = scripts.filter(s => s.type === 'onChange');
      if (onChangeScripts.length > 3) {
         conflicts.push({
          type: 'Scripting Complexity',
          severity: 'Medium',
          table,
          description: `High density of onChange Client Scripts (${onChangeScripts.length}).`,
          items: onChangeScripts.map(s => s.name)
        });
      }
    });

    res.json({
      success: true,
      stats: {
        businessRules: businessRules.length,
        uiPolicies: uiPolicies.length,
        clientScripts: clientScripts.length,
        scriptIncludes: scriptIncludes.length
      },
      conflicts,
      scriptIncludes,
      brByTable,
      upByTable,
      csByTable
    });
  } catch (err) {
    next(err);
  }
});

export default router;
