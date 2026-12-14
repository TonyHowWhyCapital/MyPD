// 桌面版

import fs from 'fs';
import { isPdmFile, applyDataSourceToPdm } from './pdm';
import path from 'path';
import moment from 'moment';
import * as _ from 'lodash/object';
import { projectSuffix } from '../../profile';
import { langAuto, resolveLang } from './variable';
import {defaultJVM, transform} from './datasource_util';
import { FormatMessage } from 'components';
import {postWorkerFuc} from './event_tool';
import {compareVersion} from './update';
import {engineText} from './locale/text';
import {parseConnLibrary, serializeConnLibrary} from './conn_library';
const { execFile } = require('child_process');

const { ipcRenderer, shell } = require('electron');
const { app, dialog } = require('@electron/remote');

const user_config = 'user_config.json';
const project_config = 'project_config.json';
const base_path = 'userData';
const basePath = app.getPath(base_path);
// 此处分为两个目录 一个为用户的配置信息user_config 一个为通用的项目配置信息project_config
const userConfigPath = basePath + path.sep + user_config;
const projectConfigPath = basePath + path.sep + project_config;
// 执行jar包时输出的json文件路径
const execJarOut = basePath + path.sep;
// 删除整个目录 包括目下的所有文件
const deleteDirectoryFile = (dirPath) => {
  if (fs.existsSync(dirPath)) {
    fs.readdirSync(dirPath).forEach((file) => {
      const curPath = `${dirPath}${path.sep}${file}`;
      if (fs.lstatSync(curPath).isDirectory()) {
        deleteDirectoryFile(curPath);
      } else {
        fs.unlinkSync(curPath);
      }
    });
    fs.rmdirSync(dirPath);
  }
};
// 判断目录是否存在 如果不存在则创建
export const ensureDirectoryExistence = (dirPath) => {
  if (!fs.existsSync(dirPath)) {
    const parentDir = path.dirname(dirPath);
    ensureDirectoryExistence(parentDir);
    fs.mkdirSync(dirPath);
  }
};
// 文件名和路径拼接
export const dirSplicing = (dir, fileName) => {
 return path.join(dir, fileName);
};
// 获取文件所在的目录
export const dirname = (file) => {
  return path.dirname(file);
};
// 判断文件是否已经存在
// where the app keeps what belongs to this user and to no project file
export const userDataDir = () => basePath;
// 界面上的小偏好（如首页的显示方式），存成 userData 下的一个文件，立即落盘
const uiStatePath = basePath + path.sep + 'ui_state.json';
const readUiState = () => {
  try {
    const data = JSON.parse(fs.readFileSync(uiStatePath, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch (e) {
    return {};
  }
};
export const getUiState = (key, fallback) => {
  const value = readUiState()[key];
  return value === undefined ? fallback : value;
};
export const setUiState = (key, value) => {
  try {
    fs.writeFileSync(uiStatePath, JSON.stringify({ ...readUiState(), [key]: value }, null, 2));
  } catch (e) {
    // 偏好没存上不影响使用
  }
};

// 设定中由这台电脑上所有项目共用的部分（shared_settings.js 的可携形式）
const sharedSettingsPath = basePath + path.sep + 'shared_settings.json';
// -> the shared settings, or null when there are none yet
export const getSharedSettings = () => {
  let text;
  try {
    text = fs.readFileSync(sharedSettingsPath, 'utf8');
  } catch (e) {
    return null;
  }
  try {
    const data = JSON.parse(text.replace(/^﻿/, ''));
    if (data && data.settings && typeof data.settings === 'object') {
      return data.settings;
    }
  } catch (e) {
    // falls through to keeping the file aside
  }
  // a damaged file is kept for the user instead of being overwritten by the next settings
  try {
    fs.renameSync(sharedSettingsPath, `${sharedSettingsPath}.corrupt-${Date.now()}`);
  } catch (e) {
    // the settings are still treated as missing
  }
  return null;
};
// -> whether the settings were written
export const setSharedSettings = (settings) => {
  const temp = `${sharedSettingsPath}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify({
      version: 1,
      updatedAt: moment().format('YYYY-MM-DD HH:mm:ss'),
      settings,
    }, null, 2));
    fs.renameSync(temp, sharedSettingsPath);
    return true;
  } catch (e) {
    return false;
  }
};

// 文件的修改时间与大小，文件不存在或无法读取时返回 null
export const fileStat = (filePath) => {
  try {
    const stat = fs.statSync(filePath);
    return { modifiedTime: stat.mtimeMs, size: stat.size };
  } catch (e) {
    return null;
  }
};

// 在系统文件管理器中定位到该文件
export const showFileInFolder = (filePath) => {
  shell.showItemInFolder(filePath);
};

export const fileExists = (filePath) => {
  return fs.existsSync(filePath);
};
// 删除文件
export const deleteFile = (filePath) => {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
};

export const saveNormalFile = (file, dataBuffer) => {
  // 通用的文件保存方法：先写同目录临时文件并落盘，再替换原文件，避免写入中断损坏原文件
  const temp = `${file}.${process.pid}.${Date.now()}.saving`;
  return fs.promises.open(temp, 'w').then(handle => handle.writeFile(dataBuffer)
    .then(() => handle.sync())
    .finally(() => handle.close()))
    .then(() => fs.promises.rename(temp, file))
    .then(() => dataBuffer)
    .catch(err => fs.promises.unlink(temp).catch(() => {}).then(() => {
      throw err;
    }));
};

export const readNormalFile = (filePath) => {
  // 通用的文件读取方法
  return new Promise((res, rej) => {
    fs.readFile(filePath, (err, data) => {
      if (err) {
        rej(err);
      } else {
        res(data);
      }
    });
  })
};

const parseJson = (data, closeSpace = false) => {
  return new Promise((resolve, reject) => {
    if(typeof data === 'string') {
      resolve(data);
    } else {
      postWorkerFuc('json2string', true, [data, closeSpace]).then((d) => {
        resolve(d);
      }).catch((err) => {
        reject(err);
      })
    }
  });
}

export const saveJsonPromise = (filePath, data, closeSpace = false) => {
  return new Promise((res, rej) => {
    parseJson(data, closeSpace).then((tempData) => {
      const tempFilePath = filePath.endsWith('.json') ? filePath : `${filePath}.json`;
      if (!tempData) {
        rej(new Error('error'));
      } else {
        saveNormalFile(tempFilePath, tempData).then((data) => {
          res(data);
        }).catch((err) => {
          rej(err);
        });
      }
    }).catch(rej);
  });
};

export const readJsonPromise = (filePath) => {
  return new Promise((res, rej) => {
    const tempFilePath = filePath.endsWith('.json') ? filePath : `${filePath}.json`;
    readNormalFile(tempFilePath).then((data) => {
      postWorkerFuc('string2json', true, [data.toString()]).then((d) => {
        res(d);
      }).catch((err) => {
        rej(err);
      })
    }).catch((err) => {
      rej(err);
    });
  });
};

export const getDbxDefaultFile = () => {
  return path.join(app.getPath('appData'), 'com.dbx.app', 'dbx.db');
};

// MyPD 连接档：本机所有项目共用的连接库，密码以明文保存（与项目文件相同），仅限本人读写
export const getConnLibraryFile = () => path.join(userDataDir(), 'mypd-connections.json');

// 文件不存在时为空；文件无法解析时拒绝，避免保存时覆盖读不懂的文件
export const readConnLibrary = () => fs.promises.readFile(getConnLibraryFile(), 'utf8')
  .then((text) => {
    const found = parseConnLibrary(text);
    if (!found.ok) {
      throw new Error(`Invalid MyPD connection file: ${getConnLibraryFile()}`);
    }
    return found.connections;
  }, (err) => {
    if (err && err.code === 'ENOENT') {
      return [];
    }
    throw err;
  });

export const saveConnLibrary = (connections) => {
  const file = getConnLibraryFile();
  const temp = `${file}.${process.pid}.${Date.now()}.saving`;
  return fs.promises.mkdir(path.dirname(file), { recursive: true })
    .then(() => fs.promises.open(temp, 'w', 0o600))
    .then(handle => handle.writeFile(serializeConnLibrary(connections))
      .then(() => handle.sync())
      .finally(() => handle.close()))
    .then(() => fs.promises.rename(temp, file))
    .then(() => connections)
    .catch(err => fs.promises.unlink(temp).catch(() => {}).then(() => {
      throw err;
    }));
};

// DBeaver 默认工作区的连接文件；Windows 在 %APPDATA%，其他系统在用户目录下
export const getDBeaverDefaultFile = () => {
  const home = app.getPath('home');
  const base = { darwin: path.join(home, 'Library'), win32: app.getPath('appData') }[process.platform]
    || path.join(home, '.local', 'share');
  return path.join(base, 'DBeaverData', 'workspace6', 'General', '.dbeaver', 'data-sources.json');
};

// DBX 的连接保存在 SQLite 文件中，使用系统自带的 sqlite3 以只读方式读取
export const readDbxConnections = (filePath) => {
  return new Promise((res, rej) => {
    const sqlite = process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3';
    execFile(sqlite, ['-readonly', '-json', filePath, 'select config_json from connections'],
      {maxBuffer: 64 * 1024 * 1024}, (err, stdout, stderr) => {
        if (err) {
          rej(new Error(`${stderr || err.message}`.trim()));
        } else {
          try {
            res(stdout.trim() ? JSON.parse(stdout) : []);
          } catch (e) {
            rej(e);
          }
        }
      });
  });
};

export const readPdmFile = (filePath) => {
  return readNormalFile(filePath).then(data => data.toString());
};

export const savePdmFile = (filePath, dataSource) => {
  return readPdmFile(filePath).then((xml) => {
    const result = applyDataSourceToPdm(xml, dataSource);
    if (result !== xml) {
      const backup = `${filePath}.bak`;
      if (!fs.existsSync(backup)) {
        fs.copyFileSync(filePath, backup);
      }
      // 先写临时文件再替换，避免写入中断损坏原文件
      const temp = `${filePath}.saving`;
      fs.writeFileSync(temp, result);
      fs.renameSync(temp, filePath);
    }
    return result;
  });
};

export const saveJsonPromiseAs = (data, refactor) => {
  const tempData = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  const extensions = [`${projectSuffix}.json`];
  return new Promise((res, rej) => {
    saveFile(tempData, [{ name: projectSuffix, extensions: extensions}], (path) => {
      if (!path.endsWith('.json')) {
        return `${path}.${projectSuffix}.json`;
      }else if (!path.endsWith(`.${projectSuffix}.json`)) {
        return path.replace(/\.json$/g, `.${projectSuffix}.json`);
      }
      return path;
    }, {
      defaultPath: typeof data === 'string' ? '' : data.name,
    }, refactor).then(({filePath}) => res(filePath)).catch(err => rej(err));
  });
};

export const getUserConfig = () => {
  return new Promise((res, rej) => {
    // 获取用户的配置信息
    const defaultUserConfigData = {
      projectHistories: [], // 历史项目记录
      lang: langAuto, // 当前应用使用的语言，默认跟随系统
    };
    const defaultProjectConfigData = {
      commonFields: [], // 通用字段信息 多个项目可通用
    };
    /*
    * %APPDATA% Windows 中
    * $XDG_CONFIG_HOME or ~/.config Linux 中
    * ~/Library/Application Support macOS 中
    * */
    const getData = (path, defaultData) => {
      return new Promise((r, j) => {
        readJsonPromise(path).then((data) => {
          r({
            ...defaultData,
            ...data,
          });
        }).catch((readErr) => {
          // 如果用户信息报错 则需要使用默认数据进行覆盖；文件存在但已损坏时先保留一份，避免设置被静默清空
          const tempFilePath = path.endsWith('.json') ? path : `${path}.json`;
          if (readErr?.code !== 'ENOENT' && fs.existsSync(tempFilePath)) {
            try {
              fs.renameSync(tempFilePath, `${tempFilePath}.corrupt-${Date.now()}`);
            } catch (e) {
              // 无法保留损坏文件时仍继续使用默认数据
            }
          }
          saveJsonPromise(path, defaultData).then(() => {
            r(defaultData);
          }).catch((err) => {
            rej(err);
          })
        });
      })
    };
    Promise.all([getData(userConfigPath, defaultUserConfigData),
      getData(projectConfigPath, defaultProjectConfigData)]).then(([user, project]) => {
        // 文件中保存的是语言设置（可为 auto），运行时使用解析后的实际语言
        const result = [{
          ...user,
          langSetting: user.lang,
          lang: resolveLang(user.lang, app.getLocale()),
        }, project];
        res(result);
    }).catch((err) => {
      rej(err);
    });
  });
};

export const saveUserConfig = (data = []) => {
  return new Promise((res, rej) => {
    const user = data[0] || {};
    Promise.all([saveJsonPromise(userConfigPath, {
      ..._.omit(user, ['langSetting']),
      lang: user.langSetting || user.lang,
    }, true),
      saveJsonPromise(projectConfigPath, data[1] || {}, true)]).then((result) => {
      res(result);
    }).catch((err) => {
      rej(err);
    });
  });
};

export const saveFile = (data, filters, fileValidate, options, refactor) => {
  // 将调用系统的目录弹出框
  return new Promise((res, rej) => {
    dialog.showSaveDialog({
      filters: filters || [],
      ...options,
    }).then(({filePath}) => {
      if (filePath) {
        let tempFile = filePath;
        if (fileValidate) {
          // 需要重组文件名
          tempFile = fileValidate(filePath);
        }
        saveNormalFile(tempFile, refactor ? refactor(data, tempFile) : data).then((data) => {
          res({
            data,
            filePath: tempFile,
          });
        }).catch((err) => {
          rej(err);
        })
      } else {
        rej(new Error());
      }
    }).catch((err) => {
      rej(err);
    })
  });
};

export const openFile = (filters) => {
  return new Promise((res, rej) => {
    dialog.showOpenDialog({
      filters: filters || []
    }).then(({filePaths}) => {
      if (filePaths.length > 0) {
        readNormalFile(filePaths[0]).then((data) => {
          res(data);
        }).catch((err) => {
          rej(err);
        });
      }
    }).catch((err) => {
      rej(err);
    })
  });
};

export const getJavaHome = () => {
  return process.env.JAVA_HOME || process.env.JER_HOME || '';
};

export const openFileOrDirPath = (filters, properties, rest) => {
  return new Promise((res, rej) => {
    dialog.showOpenDialog({
      ...rest,
      filters: filters || [],
      properties: properties || ['openFile'], // 默认是打开文件
    }).then(({filePaths}) => {
      if (filePaths.length > 0) {
        res(filePaths[0])
      }
    }).catch((err) => {
      rej(err);
    })
  });
};

export const openProjectFilePath = (errorFileMessage, suffix) => {
  const tempSuffix = suffix || projectSuffix;
  const extensions = suffix ? [suffix] : [`${projectSuffix}.json`, 'chnr.json', 'pdm', 'PDM'];
  return new Promise((res, rej) => {
    openFileOrDirPath([{ name: tempSuffix, extensions: extensions}]).then((file) => {
      if (extensions.every(e => !file.endsWith(`.${e}`)) && !(isPdmFile(file) && !suffix)) {
        // 项目名不符合规范 抛出异常
        rej(new Error(errorFileMessage || 'Invalid project file'));
      } else {
        res(file);
      }
    }).catch((err) => {
      rej(err);
    })
  });
};

const getProject = (project, type) => {
  const tempArray = project.split(path.sep);
  if (type === 'name') {
    return tempArray[tempArray.length - 1].split('.pdman.json')[0];
  }
  return tempArray.splice(0, tempArray.length - 1).join(path.sep);
};


export const getAllVersionFile = (p, data) => {
  // 获取当前项目的所有版本数据
  const versionDir = path.join(path.dirname(p), `.version_${data.name}`);
  if (!fs.existsSync(versionDir)) {
    return Promise.resolve([]);
  }
  return new Promise((res, rej) => {
    fs.readdir(versionDir, async (err, files) => {
      if (!err) {
        // 读取所有的文件信息 此处需要过滤其他无效的文件(目前先过滤非json文件，以.开头的文件)
        const allFiles = files.filter(f => f.endsWith('.json') && !f.startsWith('.'));
        res(allFiles.map(f => f.replace(/.json$/, '')).sort((a, b) => {
          if(compareVersion(a, b.split('.'))) {
            return -1;
          }
          return 1;
        }))
      } else {
        res([]);
      }
    })
  });
}

export const getAllVersionProject = (p, data, names) => {
  // 获取当前项目的所有版本数据
  const versionDir = path.join(path.dirname(p), `.version_${data.name}`);
  if (!fs.existsSync(versionDir)) {
    return Promise.resolve([]);
  }
  return Promise.all(names.map(f => {
    return new Promise((resolve, reject) => {
      readJsonPromise(path.join(versionDir, `${f}.json`)).then((version) => {
        resolve(_.omit(version, ['data']));
      }).catch((err) => {
        reject(err);
      })
    })
  }));
};

export const getOneVersion = (p, data, version) => {
  const versionDir = path.join(path.dirname(p), `.version_${data.name}`);
  return readJsonPromise(path.join(versionDir, `${version.name}.json`));
}

export const removeAllVersionProject = (project) => {
  // 获取当前项目的所有版本数据
  const proName = getProject(project, 'name');
  const proPath = getProject(project, 'path');
  const proVersionPath = `${proPath}${path.sep}.${proName}.version${path.sep}`;
  deleteDirectoryFile(proVersionPath);
};

export const getPathStep = () => {
  return path.sep;
};

export const execFileCmd = (cmd, params, cb) => {
  execFile(cmd, params,
    {
      maxBuffer: 100 * 1024 * 1024 * 1024, // 1G
    },
    (error, stdout, stderr) => {
      cb && cb(error, stdout, stderr);
    });
};

export const connectDB = (dataSource, config, params = {}, cmd, callback) => {
  // the engine answers in Simplified Chinese; a message is shown in the language in use
  const cb = callback && ((result) => {
    callback(result && typeof result.body === 'string'
      ? { ...result, body: engineText(result.body) } : result);
  });
  // 创建临时文件
  const tempParams = {...params};
  const outFile = `${execJarOut}${moment().unix()}.json`;
  const sinerFile = `${execJarOut}${moment().unix()}-siner.json`;
  if ('sinerFile' in tempParams) {
    // 需要创建临时项目文件 转换字段
    const updateFields = (data) => {
      return (data || []).map(e => {
        const fields = (e.fields || []);
        return {
          ...e,
          indexes: (e.indexes || []).map(i => ({
            ...i,
            fields: (i.fields || []).map((f) => {
              return {
                ...f,
                fieldDefKey:
                    fields.find(field => field.id === f.fieldDefKey)?.defKey || f.fieldDefKey
              };
            }),
          })),
          fields: fields.map(f => {
            return {
              ...f,
              ...transform(f, dataSource, undefined, undefined, undefined, ['refDict']),
            };
          })
        }
      })
    };
    fs.writeFileSync(sinerFile, JSON.stringify({
      ...dataSource,
      entities: updateFields(dataSource.entities),
      views: updateFields(dataSource.views),
    }));
    tempParams.dataFile = sinerFile;
    tempParams.sinerFile = sinerFile;
  }
  console.log(outFile);
  const getParam = (params) => {
    const paramArray = [];
    Object.keys(params).forEach((p) => {
      if (p !== 'customer_driver') {
        const param = params[p] || '';
        const value = param.includes(' ') ? `"${param}"` : param;
        paramArray.push(`${p}='${value}'`);
      } if (p === 'driver') {
        paramArray.push(`driver_class_name='${params[p]}'`);
      }
    });
    return paramArray.concat(`out='${outFile}'`);
  };
  const javaHome = config?.javaHome || _.get(dataSource, 'profile.javaHome', '');
  const jvm = ('jvm' in (config || {})) ? config.jvm : defaultJVM;
  const jar = ipcRenderer.sendSync('jarPath');
  if (!fs.existsSync(jar)) {
    cb && cb({
      status : "FAILED",
      body: FormatMessage.string({id: 'config.JavaHomeConfigResult.notFoundJar', data: {path: jar}}),
    });
    return null;
  }
  const tempValue = javaHome ? `${javaHome}${path.sep}bin${path.sep}java` : 'java';
  const customerDriver = _.get(tempParams, 'customer_driver', '');
  const commend = [
    '-Dfile.encoding=utf-8',
    ...jvm.split(' '),
    '-jar', jar, cmd,
    ...getParam(tempParams),
  ];
  if (customerDriver) {
    commend.unshift(`-Xbootclasspath/a:${customerDriver}`);
  }
  return execFile(tempValue, commend,
    {
      maxBuffer: 100 * 1024 * 1024 * 1024, // 1G
    },
    (error, stdout, stderr) => {
      if('sinerFile' in tempParams) {
        // 删除临时项目文件
        deleteFile(sinerFile);
      }
      if (params.imgDir) {
        // 删除临时文件夹
        // deleteDirectoryFile(params.imgDir);
      }
      if (error) {
        let tempError = error.message || stderr || stdout;
        if (/spawn .* ENOENT/.test(tempError)) {
          tempError = FormatMessage.string({id: 'config.JavaHomeConfigResult.notFoundJDK'});
        } else if (/java\.lang\.OutOfMemoryError/.test(tempError)) {
          tempError = FormatMessage.string({id: 'config.JavaHomeConfigResult.outOfMemoryError'});
        }
        cb && cb({
          status : "FAILED",
          body: tempError,
        });
      } else {
        readJsonPromise(outFile).then((d) => {
          cb && cb(d);
        }).catch(err => {
          cb && cb({
            status : "FAILED",
            body : err.message,
          });
        }).finally(() => {
          // 删除该文件
          deleteFile(outFile);
        });
      }
      //const result = (stdout || stderr || error.message);
      //cb && cb(error ? result : null);
    });
};

// 以引擎 jar 自带的驱动运行 build/jar/tools 下的小工具，结果为其输出文件中的 body
const runJavaTool = (main, dataSource, config, params = {}) => {
  return new Promise((res, rej) => {
    const jar = ipcRenderer.sendSync('jarPath');
    const outFile = `${execJarOut}${moment().unix()}-${main}.json`;
    const javaHome = config?.javaHome || _.get(dataSource, 'profile.javaHome', '');
    const args = [
      '-Dfile.encoding=utf-8',
      '-cp', jar,
      `-Dloader.path=${path.join(path.dirname(jar), 'tools')}${path.sep}`,
      `-Dloader.main=mypd.${main}`,
      'org.springframework.boot.loader.PropertiesLauncher',
      ...['driver_class_name', 'url', 'username', 'password'].map(k => `${k}='${params[k] || ''}'`),
      `out='${outFile}'`,
    ];
    if (params.customer_driver) {
      args.unshift(`-Xbootclasspath/a:${params.customer_driver}`);
    }
    execFile(javaHome ? path.join(javaHome, 'bin', 'java') : 'java', args, (error, stdout, stderr) => {
      readJsonPromise(outFile).then((d) => {
        d.status === 'SUCCESS' ? res(d.body) : rej(new Error(engineText(d.body)));
      }).catch(() => {
        rej(new Error(`${stderr || error?.message || stdout}`.trim()));
      }).finally(() => deleteFile(outFile));
    });
  });
};

// 列出连接所在服务器上的数据库
export const listDatabases = (dataSource, config, params) => {
  return runJavaTool('ListDatabases', dataSource, config, params);
};

// 读取各字段在数据库中记录的数据域
export const listColumnDomains = (dataSource, config, params) => {
  return runJavaTool('ListColumnDomains', dataSource, config, params);
};

export const copyFile = (defaultPath, filters) => {
  return new Promise((res, rej) => {
    dialog.showSaveDialog({
      defaultPath: (filters || [])[0]?.name,
      filters: filters || []
    }).then(({filePath}) => {
      if (filePath) {
        fs.copyFile(defaultPath, filePath, (err) => {
          if (!err) {
            res(filePath);
          } else {
            rej(err);
          }
        });
      }
    }).catch((err) => {
      rej(err);
    });
  });
};

export const saveTempImages = (images, imageType) => {
  // 创建临时目录
  const userConfigPath = basePath + path.sep + 'temp_img';
  // 删除临时文件夹
  deleteDirectoryFile(userConfigPath);
  // 重新创建临时文件夹
  ensureDirectoryExistence(userConfigPath);
  return new Promise((res, rej) => {
    Promise.all(images.map(i => {
      const filePath = userConfigPath + path.sep + (i.group ? `${i.group}-${i.fileName}` : i.fileName) + `.${imageType}`;
      return saveNormalFile(filePath, i.data);
    })).then(() => {
      res(userConfigPath);
    }).catch((err) => {
      rej(err);
    })
  });
};

export const saveImages = (images, imageType) => {
  return new Promise((res, rej) => {
    openFileOrDirPath([], ['openDirectory']).then((p) => {
      if (p) {
        Promise.all(images.map(i => {
          const filePath = p + path.sep + i.fileName + '.' + imageType;
          const dataBuffer = Buffer.from(i.data.replace(/^data:image\/\w+\+*\w+;base64,/, ""), 'base64');
          return saveNormalFile(filePath, dataBuffer);
        })).then(() => {
          res();
        }).catch((err) => {
          rej(err);
        })
      } else {
        rej(new Error());
      }
    }).catch((err) => {
      rej(err);
    })
  });
};

const getDefaultTemplate = (ext, name) => {
  return ipcRenderer.sendSync('template', {ext, name});
}

export const saveAsTemplate = (name, ext) => {
  return copyFile(getDefaultTemplate(ext, name), [{name: name, extensions: [ext]}]);
};

export const selectDir = (name, type) => {
  return new Promise((res, rej) => {
    openFileOrDirPath([], ['openDirectory']).then((dir) => {
      res(`${dir}${path.sep}${name}-${moment().format('YYYYMDHHmmss')}.${type}`);
    });
  })
}

export const selectWordFile = (dataSource, template) => {
  const name = _.get(dataSource, 'name');
  let defaultPath = template || getDefaultTemplate('docx', 'MyPD-docx-tpl');
  return new Promise((res, rej) => {
    openFileOrDirPath([], ['openDirectory']).then((dir) => {
      res([`${dir}${path.sep}${name}-${moment().format('YYYYMDHHmmss')}.docx`, defaultPath]);
    });
  })
};

export const writeLog = (err) => {
  const logPath = `${basePath}${path.sep}${moment().format('YYYY-M-D-HH-mm-ss')}-error-log.txt`;
  return new Promise((res) => {
    saveNormalFile(logPath,err.stack)
        .then(() => res(logPath))
  });
};

export const getLogPath = () => {
  return path.join(app.getPath('home'), '/logs/chiner');
}

export const showItemInFolder = () => {
  shell.openPath(getLogPath());
}

export const showErrorLogFolder = (file) => {
  shell.openPath(file);
}

export const basename = (fileName, extension) => {
  return path.basename(fileName, extension);
}

export const getBackupAllFile = ({info, data}, callback) => {
  if (info) {
    try {
      const dir = path.join(path.dirname(info), `.back_${data.name}`);
      // 文件名-backup-${年月日时分秒}.chnr.json
      //const name = basename(info, '.json');
      ensureDirectoryExistence(dir);
      const reg = new RegExp(`T\(\\d)+.pdma.json`);
      fs.readdir(dir, (error, files) => {
        if (!error) {
          try {
            const allFiles = files.filter(f => reg.test(f)).sort((a, b) => {
              return a.match(/(\d)+/)[0] - b.match(/(\d)+/)[0];
            });
            // 默认保存100条历史数据
            if (allFiles.length >= 100) {
              // 删除最旧的
              const file = path.join(dir, allFiles[0]);
              if (fs.existsSync(file)) {
                fs.unlinkSync(file);
              }
            }
            const fileName = `T${moment().format('YYYYMMDDHHmmss')}.pdma.json`;
            // 非同步写入，避免在主线程阻塞 UI
            fs.writeFile(path.join(dir, fileName), JSON.stringify(data), (err) => {
              callback && callback(err || undefined);
            });
          } catch (e) {
            callback && callback(e);
          }
        } else {
          callback && callback(error);
        }
      });
    } catch (e) {
      callback && callback(e);
    }
  } else {
    callback && callback();
  }
};

export const getBackupAllFileData = ({info, data}, callback) => {
  if (info) {
    try {
      const dir = path.join(path.dirname(info), `.back_${data.name}`);
      const reg = new RegExp(`T\(\\d)+.pdma.json`);
      fs.readdir(dir, (error, files) => {
        if (!error) {
          try {
            const allFiles = files.filter(f => reg.test(f))
                .sort((a, b) => {
              return b.match(/(\d)+/)[0] - a.match(/(\d)+/)[0];
            }).map(f => {
                  return {
                    file: f.match(/T(\d)+/)[0],
                    path: path.join(dir, f)
                  }
                });
            callback && callback(allFiles);
          } catch (e) {
            callback && callback([]);
          }
        } else {
          callback && callback([]);
        }
      });
    } catch (e) {
      callback && callback([]);
    }
  } else {
    callback([])
  }
}

export const deleteVersion = (versionData, dataSource, info) => {
  const versionDir = path.join(path.dirname(info), `.version_${dataSource.name}`);
  const oldVersionPath = path.join(versionDir, `${versionData.name}.json`);
  if (fs.existsSync(oldVersionPath)) {
    deleteFile(oldVersionPath);
  }
};

export const saveVersion = (versionData, oldVersion, info, dataSource) => {
  const versionDir = path.join(path.dirname(info), `.version_${dataSource.name}`);
  ensureDirectoryExistence(versionDir);
  if (oldVersion) {
    // 删除原来的数据
    deleteVersion(oldVersion, dataSource, info);
  }
  const filePath = path.join(versionDir, `${versionData.name}.json`);
  return saveJsonPromise(filePath, versionData, true);
};

export const renameVersion = (oldFilePath, newFilePath, oldData, newData) => {
  const oldVersionDir = path.join(path.dirname(oldFilePath), `.version_${oldData.name}`);
  const newVersionDir = path.join(path.dirname(newFilePath), `.version_${newData.name}`);
  if (fs.existsSync(oldVersionDir)) {
    if (oldVersionDir) {
      ensureDirectoryExistence(newVersionDir);
    }
    fs.renameSync(oldVersionDir, newVersionDir);
  }
};

export const renameBackupAllFile = (oldFilePath, newFilePath, oldData, newData) => {
  const oldBackupDir = path.join(path.dirname(oldFilePath), `.back_${oldData.name}`);
  const newBackupDir = path.join(path.dirname(newFilePath), `.back_${newData.name}`);
  if (fs.existsSync(oldBackupDir)) {
    if (oldBackupDir) {
      ensureDirectoryExistence(newBackupDir);
    }
    fs.renameSync(oldBackupDir, newBackupDir);
  }
}

export const saveAllTemplate = (data, filePath) => {
  try {
    return Promise.all(data.filter(d => d.suffix).map(d => {
      const file = path.join(filePath, d.suffix);
      ensureDirectoryExistence(dirname(file));
      return new Promise((res, rej) => {
        saveNormalFile(file, d.code).then(() => {
          res(file);
        }).catch(err => rej(err))
      });
    }));
  } catch (e) {
    return Promise.reject(e);
  }
};

export const extractFile = (filePath) => {
  return readNormalFile(filePath);
};


export const getFilePath = (path) => {
  return ipcRenderer.sendSync('loadFile',{path});
}
