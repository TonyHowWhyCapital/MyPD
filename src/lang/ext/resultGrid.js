// The result grid's own texts beyond those of sqlConsole.grid: the menu of a heading, and the
// item the "copy as SQL" forms are listed under.
export default {
  zh: {
    resultGrid: {
      head: {
        sortAsc: '升序排序',
        sortDesc: '降序排序',
        unsort: '取消这栏的排序',
        clearSorts: '清除全部排序',
        selectColumn: '选取整栏',
        copyName: '复制栏名',
        fitColumn: '最适栏宽（这一栏）',
        fitAll: '全部栏位最适栏宽',
        reset: '还原栏位',
      },
      copyAsSql: '复制成 SQL',
    },
  },
  en: {
    resultGrid: {
      head: {
        sortAsc: 'Sort ascending',
        sortDesc: 'Sort descending',
        unsort: 'Remove this column from the sort',
        clearSorts: 'Clear every sort',
        selectColumn: 'Select the column',
        copyName: 'Copy the column name',
        fitColumn: 'Best width (this column)',
        fitAll: 'Best width of every column',
        reset: 'Reset columns',
      },
      copyAsSql: 'Copy as SQL',
    },
  },
  // the conversion keeps 升序 and 降序, where Taiwan writes 遞增 and 遞減; the rest it converts as
  // Taiwan writes it (欄, 最適欄寬)
  zhTW: {
    resultGrid: {
      head: {
        sortAsc: '遞增排序',
        sortDesc: '遞減排序',
      },
    },
  },
};
