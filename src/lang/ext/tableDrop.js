// The texts of dropping a table of the database tree on the model tree.
export default {
  zh: {
    tableDrop: {
      noConnection: '找不到这条数据库连接，读不到表结构。请先到"工具栏/数据库"配置好它。',
      viewNamed: '模型里已有同名的视图：{names}。数据表和视图不能同名，请先改掉其中一个。',
      confirmTitle: '更新已有的数据表',
      confirmMessage: '模型里已经有数据表 {names}。要用数据库里的定义更新它吗？数据库里有的字段会按字段代码覆盖，只在模型里添加的字段会保留。',
      notFound: '数据库没有返回数据表 {names}。不在这条连接默认 schema 下的表，用拖动的方式读不到。',
      added: '已添加数据表 {name}',
      updated: '已更新数据表 {name}',
      addedMany: '已添加 {count} 张数据表',
      updatedMany: '已更新 {count} 张数据表',
      mixed: '已添加 {added} 张数据表，更新 {updated} 张',
      reading: '正在读取数据表 {done}/{total}',
      domains: '正在读取字段的 domain',
      adding: '正在加入项目',
    },
  },
  en: {
    tableDrop: {
      noConnection: 'This database connection is gone, so the table cannot be read. Set it up under Toolbar / Database first.',
      viewNamed: 'The model already has a view of that name: {names}. A table and a view cannot share a name, so rename one of them first.',
      confirmTitle: 'Update the existing table',
      confirmMessage: 'The model already has the table {names}. Update it from the database? The fields the database has are overwritten by their code, the fields that only the model has are kept.',
      notFound: 'The database returned no table {names}. A table outside the connection\'s default schema cannot be read by dragging it.',
      added: 'Table {name} added',
      updated: 'Table {name} updated',
      addedMany: '{count} tables added',
      updatedMany: '{count} tables updated',
      mixed: '{added} tables added, {updated} updated',
      reading: 'Reading tables {done}/{total}',
      domains: 'Reading the domains of the columns',
      adding: 'Adding them to the project',
    },
  },
  // the conversion writes 返回 where Taiwan writes 傳回, and 按 where it writes 依
  zhTW: {
    tableDrop: {
      confirmMessage: '模型裡已經有資料表 {names}。要用資料庫裡的定義更新它嗎？資料庫裡有的欄位會依欄位代碼覆蓋，只在模型裡新增的欄位會保留。',
      notFound: '資料庫沒有傳回資料表 {names}。不在這條連線預設 schema 下的資料表，用拖曳的方式讀不到。',
    },
  },
};
