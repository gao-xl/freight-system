const { Client } = require('pg');
const c = new Client({
  host: '127.0.0.1',
  port: 5432,
  user: 'freight',
  password: '12345678',
  database: 'freight_test',
});
c.connect()
  .then(() => c.query('SELECT current_user, current_database() AS db, version() AS ver'))
  .then((r) => {
    console.log('✓ 密码正确，连接成功');
    console.log('用户:', r.rows[0].current_user);
    console.log('数据库:', r.rows[0].db);
    console.log('PG版本:', r.rows[0].ver.slice(0, 50));
  })
  .catch((e) => console.log('✗ 连接失败:', e.message))
  .finally(() => c.end());
