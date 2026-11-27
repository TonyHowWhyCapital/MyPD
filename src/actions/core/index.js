import moment from 'moment';
import _ from 'lodash/object';
//import crypto from 'crypto';

import {
  saveJsonPromise, readJsonPromise, saveJsonPromiseAs, openProjectFilePath,
removeAllVersionProject, openFileOrDirPath, ensureDirectoryExistence,
  renameVersion,
  dirSplicing, fileExists, deleteFile, basename, writeLog, getBackupAllFile, renameBackupAllFile,
  readPdmFile, savePdmFile, getSharedSettings, setSharedSettings,
} from '../../lib/middle';
import {portableSettings, applySettings, diffSettings} from '../../lib/shared_settings';
import { isPdmFile, pdmToDataSource, rememberSource } from '../../lib/pdm';
import { openLoading, closeLoading, optReset, STATUS } from '../common';
//import { pdman2sino, version2sino } from '../../lib/datasource_util';
import { removeHistory, addHistory, updateHistory } from '../config';
import allLangData from '../../lang';
import { projectSuffix } from '../../../profile';
import emptyProject from '../../lib/template/empty';
import schemaVersion from '../../lib/schemaVersion';
import {reduceProject, transformationData, getEmptyEntity} from '../../lib/datasource_util';
import {localizeProject, getEmptyProject} from '../../lib/locale/project';
import {setMemoryCache} from '../../lib/cache';
import * as template from '../../lib/template';
import {compareVersion} from '../../lib/update';
import {syncProject, notifySync} from '../../lib/glossary_session';
import {EDIT, READING} from '../../lib/variable';

// 保存到项目文件中的是数据格式版本（迁移用），与产品版本号无关
const version = schemaVersion;

/*
* 核心的action 负责整个项目的保存和删除
* */

/*
 * action 类型
 */

export const SAVE_PROJECT_SUCCESS = 'SAVE_PROJECT_SUCCESS'; // 保存成功
export const SAVE_PROJECT_FAIL = 'SAVE_PROJECT_FAIL'; // 保存失败

export const READ_PROJECT_SUCCESS = 'READ_PROJECT_SUCCESS'; // 读取成功
export const READ_PROJECT_FAIL = 'READ_PROJECT_FAIL'; // 读取失败

export const CREATE_PROJECT_SUCCESS = 'CREATE_PROJECT_SUCCESS'; // 创建成功
export const CREATE_PROJECT_ERROR = 'CREATE_PROJECT_ERROR'; // 创建失败

export const UPDATE_PROJECT = 'UPDATE_PROJECT'; // 更新项目
export const CLOSE_PROJECT = 'CLOSE_PROJECT'; // 关闭项目

export const UPDATE_PROJECT_INFO = 'UPDATE_PROJECT_INFO'; // 更新项目信息

/*
 * action 创建函数
 */

const saveProjectSuccess = (data) => {
  return {
    type: SAVE_PROJECT_SUCCESS,
    data,
  };
};

const saveProjectFail = (err) => {
  return {
    type: SAVE_PROJECT_FAIL,
    data: err,
  };
};

const readProjectSuccess = (data, path, isDemoProject, mode, sharedSettingsDiff = []) => {
  return {
    type: READ_PROJECT_SUCCESS,
    data: {
      isDemoProject,
      info: path,
      data,
      mode,
      // the shared settings this project differs in, asked about once it is on screen
      sharedSettingsDiff,
    },
  };
};

const readProjectFail = (err) => {
  return {
    type: READ_PROJECT_FAIL,
    data: err,
  };
};

const createProjectSuccess = (data, path) => {
  return {
    type: CREATE_PROJECT_SUCCESS,
    data: {
      info: path,
      data,
    },
  };
};

const createProjectError = (error) => {
  return {
    type: CREATE_PROJECT_ERROR,
    data: error,
  };
};

export const updateProjectInfo = (info) => {
  return {
    type: UPDATE_PROJECT_INFO,
    data: info,
  };
};

export const autoSaveProject = (data) => {
  // 此处为异步操作
  const time = moment().format('YYYY-M-D HH:mm:ss');
  const tempData = {
    ...data,
    updatedTime: time,
    version,
  };
  return (dispatch, getState) => {
    const info = getState()?.core?.info;
    const mode = getState()?.core?.mode;
    // PDM 文件只在用户主动保存时写回
    if (mode !== READING && !isPdmFile(info)) {
      getBackupAllFile({info, data: tempData}, () => {
        saveJsonPromise(info, tempData)
            .catch((err) => {
              writeLog(err);
            });
      });
    }
  };
};

// eslint-disable-next-line no-unused-vars
let isSaving = false;

export const saveProject = (data, title, saveAs, callback) => {
  isSaving = true;
  // 此处为异步操作
  const time = moment().format('YYYY-M-D HH:mm:ss');
  const tempData = {
    ...data,
    createdTime: saveAs ? time : data.createdTime || time,
    updatedTime: time,
    version,
  };
  return (dispatch, getState) => {
    //dispatch(openLoading(title)); // 开启全局loading
    const info = getState()?.core?.info;
    const mode = getState()?.core?.mode;
    if(mode !== READING) {
      const getName = (p) => {
        const name = basename(p, '.json');
        return name.split('.')[0];
      };
      if (saveAs) {
        dispatch(openLoading(title)); // 开启全局loading
        saveJsonPromiseAs(tempData, (d, f) => {
          const oldData = JSON.parse(d.toString().replace(/^\uFEFF/, ''));
          oldData.name = getName(f);
          return JSON.stringify(oldData, null, 2);
        }).then((path) => {
          const name = getName(path);
          addHistory({
            describe: tempData.describe || '',
            name,
            avatar: tempData.avatar || '',
            path,
          }, (err) => {
            isSaving = false;
            if (!err) {
              tempData.name = name;
              setMemoryCache('data', tempData);
              callback && callback();
              dispatch(saveProjectSuccess(tempData));
              dispatch(updateProjectInfo(path));
            } else {
              callback && callback(err);
              dispatch(saveProjectFail(err));
            }
          })(dispatch, getState);
        })
            .catch((err) => {
              isSaving = false;
              callback && callback(err);
              dispatch(saveProjectFail(err));
            }).finally(() => {
              dispatch(closeLoading());
        });
      } else {
        dispatch(openLoading(title)); // 开启全局loading
        // 超过一千张表 不再格式化后保存 优化保存性能
        const pdmFile = isPdmFile(info);
        (pdmFile ? savePdmFile(info, tempData)
          : saveJsonPromise(info, tempData, tempData.entities?.length > 1000))
            .then(() => {
              (pdmFile ? cb => cb() : cb => getBackupAllFile({info, data: tempData}, cb))((err) => {
                isSaving = false;
                if (err) {
                  callback && callback(err);
                  dispatch(saveProjectFail(err));
                } else {
                  setMemoryCache('data', tempData);
                  callback && callback();
                  dispatch(saveProjectSuccess(tempData));
                }
              });
            })
            .catch((err) => {
              isSaving = false;
              callback && callback(err);
              dispatch(saveProjectFail(err));
            }).finally(() => {
              dispatch(closeLoading());
        });
      }
    }
  };
};

export const close = () => {
  return {
    type: CLOSE_PROJECT,
  };
};

export const closeProject = (type) => {
  return (dispatch) => {
    dispatch(optReset(type));
    dispatch(close());
  };
};

export const readProject = (path, title, getState, type, isDemoProject, mode = EDIT) => {
  return (dispatch) => {
    dispatch(openLoading(title)); // 开启全局loading
    const config = getState()?.config?.data[0];
    const readPdm = () => readPdmFile(path).then((xml) => {
      try {
        return {
          ...rememberSource(pdmToDataSource(xml, emptyProject, { createEntity: () => getEmptyEntity() }),
            path.split(/[\\/]/).pop(), xml),
          version,
        };
      } catch (e) {
        throw new Error(`${allLangData[config.lang].invalidPdmFile}: ${e.message}`);
      }
    });
    // 判断项目文件是否为只读权限
    (isPdmFile(path) ? readPdm() : readJsonPromise(path))
      .then((data) => {
        if (!data.version) {
          // 无效的项目
          const err = new Error(allLangData[config.lang].invalidProjectData);
          dispatch(readProjectFail(err));
          dispatch(closeLoading(STATUS[2], err));
        } else if (!isDemoProject && mode !== READING) {
          // built-in names, and for Traditional Chinese the texts of the model, follow the language
          const newData = localizeProject(transformationData(data), config.lang);
          // the shared glossary is pulled once, here: the project then shows as modified
          const glossarySync = newData.glossaryLink && !isPdmFile(path)
            ? syncProject(newData, path) : null;
          let openedData = glossarySync ? glossarySync.dataSource : newData;
          let cachedData = newData;
          let sharedSettingsDiff = [];
          const shared = getSharedSettings();
          if (isPdmFile(path)) {
            // built from the empty project on every open, a PDM file has no settings of its own
            if (shared) {
              openedData = applySettings(openedData, shared);
              cachedData = openedData;
            }
          } else if (!shared) {
            // the first project opened after the update brings its settings to all projects
            setSharedSettings(portableSettings(newData));
          } else {
            sharedSettingsDiff = diffSettings(openedData, shared);
          }
          // 将打开的项目记录存储到用户信息中
          addHistory({
            describe: newData.describe || '',
            name: newData.name || '',
            avatar: newData.avatar || '',
            path,
          }, (err) => {
            if (!err) {
              setMemoryCache('data', cachedData);
              dispatch(readProjectSuccess(openedData, path, isDemoProject, mode, sharedSettingsDiff));
              dispatch(closeLoading(STATUS[1], null, '', type));
              glossarySync && notifySync(glossarySync);
            } else {
              dispatch(readProjectFail(err));
              dispatch(closeLoading(STATUS[2], err));
            }
          })(dispatch, getState);
        } else {
          // built-in names, and for Traditional Chinese the texts of the model, follow the language
          const newData = localizeProject(transformationData(data), config.lang);
          setMemoryCache('data', newData);
          dispatch(readProjectSuccess(newData, path, isDemoProject, mode));
          dispatch(closeLoading(STATUS[1], null, '', type));
        }
      })
      .catch((err) => {
        dispatch(readProjectFail(err));
        dispatch(closeLoading(STATUS[2], err));
      });
  };
};

export const openDemoProject = (h, t, title, type) => {
  return (dispatch, getState) => {
    dispatch(openLoading(title));
    let tempH = h;
    let isDemoProject = t || getState().core.isDemoProject;
    if (!tempH) {
      tempH = template[isDemoProject];
    }
    // a sample project is the program's own: all of it follows the language
    const data = localizeProject(
      transformationData(compareVersion('3.5.0', tempH.version.split('.'))
        ? reduceProject(tempH, 'defKey') : tempH),
      getState()?.config?.data[0]?.lang, { known: true });
    setMemoryCache('data', data);
    dispatch(readProjectSuccess(data, '', isDemoProject, EDIT));
    dispatch(closeLoading(STATUS[1], null, '', type));
  };
};

export const openProject = (title, type, path, suffix, isDemoProject, mode) => {
  // 从系统中选择项目 无需传递路径
  return (dispatch, getState) => {
    if (path) {
      readProject(path, title, getState, type, isDemoProject, mode)(dispatch);
    } else {
      const config = getState()?.config?.data[0];
      openProjectFilePath(allLangData[config.lang].invalidProjectFile, suffix).then((filePath) => {
        readProject(filePath, title, getState, type, isDemoProject, mode)(dispatch);
      }).catch((err) => {
        dispatch(readProjectFail(err));
      });
    }
  };
};

export const createProject = (data, path, title, type) => {
  return (dispatch, getState) => {
    dispatch(openLoading(title));
    // 如果传递的路径则直接保存 反之则需要选取路径
    new Promise((res, rej) => {
      if (!path) {
        openFileOrDirPath([], ['openDirectory']).then((dir) => {
          res(dir);
        }).catch(rej);
      } else {
        // 校验目录是否存在 如果不存在则需要创建
        ensureDirectoryExistence(path);
        res(path);
      }
    }).then((projectDir) => {
      // 拼接路径和项目名
      const realFilePath = dirSplicing(projectDir, `${data.name}.${projectSuffix}.json`);
      const config = getState()?.config?.data[0];
      if (fileExists(realFilePath)) {
        throw new Error(allLangData[config.lang].createProjectExists);
      } else {
        const time = moment().format('YYYY-M-D HH:mm:ss');
        const shared = getSharedSettings();
        const project = {
          ...getEmptyProject(config.lang),
          ...data,
          version,
          createdTime: time,
          updatedTime: time,
        };
        const newData = shared ? applySettings(project, shared) : project;
        saveJsonPromise(realFilePath, newData).then(() => {
          addHistory({
            describe: newData.describe || '',
            name: newData.name || '',
            avatar: newData.avatar || '',
            path: realFilePath,
          }, (err) => {
            if (!err) {
              dispatch(createProjectSuccess(newData, realFilePath));
              dispatch(closeLoading(STATUS[1], null, '', type));
            } else {
             // dispatch(createProjectError(err));
              dispatch(closeLoading(STATUS[2], err));
            }
          })(dispatch, getState);
        }).catch((err) => {
          dispatch(createProjectError(err));
        // dispatch(closeLoading(STATUS[2], err));
        });
      }
    }).catch((err) => {
      dispatch(closeLoading(STATUS[2], err));
     // dispatch(createProjectError(err));
    });
  };
};

export const removeAllVersionProjectData = (title) => {
  return (dispatch, getState) => {
    const project = getState()?.core?.info;
    dispatch(openLoading(title));
    removeAllVersionProject(project);
    dispatch(removeAllVersionSuccess());
    dispatch(closeLoading(STATUS[1], null));
  };
};

export const updateProject = (data) => {
  return {
    type: UPDATE_PROJECT,
    data,
  };
};

export const renameProject = (newData, oldData, title, dataInfo) => {
  // 判断项目名和项目目录是否已经修改 该方法无只需触发loading操作的action
  return (dispatch, getState) => {
    dispatch(openLoading(title));
    // 1.需要调整项目文件 先新建 再删除
    const oldFilePath = dirSplicing(dataInfo.path, '');
    const newFilePath = dirSplicing(newData.path, `${newData.name}.${projectSuffix}.json`);
    const config = getState()?.config?.data[0];
    if (fileExists(newFilePath) && (oldFilePath !== newFilePath)) {
      dispatch(closeLoading(STATUS[2], allLangData[config.lang].createProjectExists));
    } else {
      saveJsonPromise(newFilePath, _.omit({
        ...oldData,
        ...newData,
        updatedTime: moment().format('YYYY-M-D HH:mm:ss'),
      }, ['path'])).then(() => {
        if (oldFilePath !== newFilePath) {
          // 删除
          deleteFile(oldFilePath);
          // 更新版本文件
          renameVersion(oldFilePath, newFilePath, oldData, newData);
          // 更新备份文件
          renameBackupAllFile(oldFilePath, newFilePath, oldData, newData);
        }
        // 2.需要更新用户配置文件
        updateHistory({
          ...oldData,
          path: oldFilePath,
        }, {
          describe: newData.describe || '',
          name: newData.name || '',
          avatar: newData.avatar || '',
          path: newFilePath,
        })(dispatch, getState);
      }).catch((err) => {
        dispatch(closeLoading(STATUS[2], err));
      });
    }
  };
};

export const removeProject = (data, title) => {
  return (dispatch, getState) => {
    dispatch(openLoading(title));
    // 删除项目
    deleteFile(data.path);
    // 更新历史记录
    removeHistory(data)(dispatch, getState);
  };
};
