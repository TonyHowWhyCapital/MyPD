export default {
  zh: {
    remarkSplit: {
      none: '没有可拆解的备注：名称与备注中都没有参数设置的备注分隔符，或者名称已经另外命名',
      confirm: '是否采用参数设置中的备注分隔符 {separator} 拆解 {count} 张数据表及其字段的备注栏？\n\n备注中分隔符之前的文字作为显示名称，之后的文字作为备注。没有备注时改为拆解名称。\n名称已经另外命名（与备注不同）的不会改动。',
      done: '已拆解 {count} 张数据表的备注栏',
    },
    pdm: {
      domainReadFail: '无法读取字段的数据域，数据表仍会导入，但字段不会关联数据域',
      saveTitle: '写回 PDM 文件',
      splitCommentTitle: '拆解备注栏',
      splitCommentConfirm: '是否采用参数设置中的备注分隔符 {separator} 拆解此 PDM 的备注栏？\n\n确定：备注中分隔符之前的文字作为显示名称，之后的文字作为备注。没有备注时改为拆解名称。名称已经另外命名（与备注不同）或没有分隔符的维持原样。\n取消：名称与备注照 PDM 文件原样导入。',
      reverseToPdm: '从数据库逆向生成 PDM 文件',
      created: '已生成 PDM 文件（{count} 张表）：{path}',
      createFail: '生成 PDM 文件失败',
      addToProjectTitle: '加入当前项目',
      addToProject: '已生成 PDM 文件（{count} 张表）：\n{path}\n\n是否同时把这些数据表加入当前项目？',
      saveConfirm: '保存将直接修改此 PDM 文件，原文件会先备份为同目录下的 .bak 文件。\n只会写入数据表、字段、主键、索引、数据域的变更；关系线、关系图布局、视图、数据字典、业务词汇表及其他内容不会写入 PDM 文件。\n如需保留全部内容，请使用“另存为”保存为项目文件。',
    },
  },
  en: {
    remarkSplit: {
      none: 'Nothing to split: no name or comment holds the remark separator of the settings, or the names were given on purpose',
      confirm: 'Split the remarks of {count} tables and their columns with the remark separator of the settings, {separator}?\n\nThe text of a comment before the separator becomes the display name, the text after it the comment. Where there is no comment the name is split instead.\nA name given on purpose (different from the comment) is not changed.',
      done: 'Remarks of {count} tables split',
    },
    pdm: {
      domainReadFail: 'The domains of the columns could not be read; tables are still imported, without domain links',
      saveTitle: 'Write back to the PDM file',
      splitCommentTitle: 'Split remarks',
      splitCommentConfirm: 'Split the comments of this PDM with the remark separator of the settings, {separator}?\n\nOK: the text of a comment before the separator becomes the display name, the text after it the comment. Where there is no comment the name is split instead. A name given on purpose (different from the comment) and a text without a separator are kept as they are.\nCancel: names and comments are imported as the PDM file has them.',
      reverseToPdm: 'Reverse a database into a PDM file',
      created: 'PDM file created ({count} tables): {path}',
      createFail: 'Could not create the PDM file',
      addToProjectTitle: 'Add to the current project',
      addToProject: 'PDM file created ({count} tables):\n{path}\n\nAlso add these tables to the current project?',
      saveConfirm: 'Saving modifies this PDM file in place. The original is first backed up as a .bak file in the same folder.\nOnly changes to tables, columns, primary keys, indexes and domains are written. Relation lines, diagram layout, views, dictionaries, the business glossary and other content are not written to the PDM file.\nUse "Save As" to keep everything in a project file.',
    },
  },
};
