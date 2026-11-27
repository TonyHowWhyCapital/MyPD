export default {
  zh: {
    sqlConsole: {
      toolbar: 'SQL 查询',
      tabTitle: 'SQL 查询 {no}',
      closeBusy: '查询正在执行，关闭后会停止执行。确定关闭吗？',
      grid: {
        copyCell: '复制单元格',
        copyRow: '复制整行',
        copyAll: '复制全部（含表头）',
        exportCsv: '导出 CSV',
        exportXlsx: '导出 XLSX',
        textClipped: '共 {length} 个字符，只显示前 {shown} 个',
        binary: '二进制，共 {length} 字节',
        binaryClipped: '二进制，共 {length} 字节，只显示前 {shown} 字节',
        cutRows: '已达到最大行数，只显示前 {count} 行',
        cutBudget: '结果太大，仅读取了前 {count} 行',
        empty: '没有数据行',
      },
    },
  },
  en: {
    sqlConsole: {
      toolbar: 'SQL query',
      tabTitle: 'SQL Query {no}',
      closeBusy: 'A query is still running. Closing the tab stops it. Close anyway?',
      grid: {
        copyCell: 'Copy cell',
        copyRow: 'Copy row',
        copyAll: 'Copy all with headers',
        exportCsv: 'Export CSV',
        exportXlsx: 'Export XLSX',
        textClipped: '{length} characters in all, the first {shown} shown',
        binary: 'Binary, {length} bytes',
        binaryClipped: 'Binary, {length} bytes in all, the first {shown} shown',
        cutRows: 'The row limit was reached, only the first {count} rows are shown',
        cutBudget: 'The result is too large, only the first {count} rows were read',
        empty: 'No rows',
      },
    },
  },
};
