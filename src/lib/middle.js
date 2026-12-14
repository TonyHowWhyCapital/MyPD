// 打包时判断是否是网页版还是桌面版

//import * as json from './json';

const saveJsonPromise = json.saveJsonPromise;
const readJsonPromise = json.readJsonPromise;
const saveJsonPromiseAs = json.saveJsonPromiseAs;
const getUserConfig = json.getUserConfig;
const saveUserConfig = json.saveUserConfig;
const getJavaHome = json.getJavaHome;
const execFileCmd = json.execFileCmd;
const getPathStep = json.getPathStep;
const openProjectFilePath = json.openProjectFilePath;
const openFileOrDirPath = json.openFileOrDirPath;
const getAllVersionProject = json.getAllVersionProject;
const getAllVersionFile = json.getAllVersionFile;
const getOneVersion = json.getOneVersion;
const removeAllVersionProject = json.removeAllVersionProject;
const connectDB = json.connectDB;
const ensureDirectoryExistence = json.ensureDirectoryExistence;
const dirSplicing = json.dirSplicing;
const fileExists = json.fileExists;
const fileStat = json.fileStat;
const userDataDir = json.userDataDir;
const getUiState = json.getUiState;
const setUiState = json.setUiState;
const getSharedSettings = json.getSharedSettings;
const setSharedSettings = json.setSharedSettings;
const showFileInFolder = json.showFileInFolder;
const deleteFile = json.deleteFile;
const dirname = json.dirname;
const saveFile = json.saveFile;
const saveTempImages = json.saveTempImages;
const saveAsTemplate = json.saveAsTemplate;
const selectWordFile = json.selectWordFile;
const selectDir = json.selectDir;
const writeLog = json.writeLog;
const showItemInFolder = json.showItemInFolder;
const getLogPath = json.getLogPath;
const showErrorLogFolder = json.showErrorLogFolder;
const basename = json.basename;
const getBackupAllFile = json.getBackupAllFile;
const readPdmFile = json.readPdmFile;
const readDbxConnections = json.readDbxConnections;
const getDbxDefaultFile = json.getDbxDefaultFile;
const getConnLibraryFile = json.getConnLibraryFile;
const readConnLibrary = json.readConnLibrary;
const saveConnLibrary = json.saveConnLibrary;
const getDBeaverDefaultFile = json.getDBeaverDefaultFile;
const listDatabases = json.listDatabases;
const listColumnDomains = json.listColumnDomains;
const readNormalFile = json.readNormalFile;
const savePdmFile = json.savePdmFile;
const saveVersion = json.saveVersion;
const deleteVersion = json.deleteVersion;
const renameVersion = json.renameVersion;
const saveAllTemplate = json.saveAllTemplate;
const saveImages = json.saveImages;
const extractFile = json.extractFile;
const renameBackupAllFile = json.renameBackupAllFile;
const getBackupAllFileData = json.getBackupAllFileData;
const getFilePath = json.getFilePath;

export {
  saveJsonPromise,
  readJsonPromise,
  saveJsonPromiseAs,
  getUserConfig,
  saveUserConfig,
  openFileOrDirPath,
  getJavaHome,
  execFileCmd,
  getPathStep,
  openProjectFilePath,
  getAllVersionProject,
  getAllVersionFile,
  getOneVersion,
  removeAllVersionProject,
  connectDB,
  ensureDirectoryExistence,
  dirSplicing,
  fileExists,
  fileStat,
  userDataDir,
  getUiState,
  setUiState,
  getSharedSettings,
  setSharedSettings,
  showFileInFolder,
  deleteFile,
  dirname,
  saveFile,
  saveTempImages,
  saveAsTemplate,
  selectWordFile,
  writeLog,
  showItemInFolder,
  getLogPath,
  showErrorLogFolder,
  basename,
  getBackupAllFile,
  readPdmFile,
  readDbxConnections,
  getDbxDefaultFile,
  getConnLibraryFile,
  readConnLibrary,
  saveConnLibrary,
  getDBeaverDefaultFile,
  listDatabases,
  listColumnDomains,
  readNormalFile,
  savePdmFile,
  saveVersion,
  deleteVersion,
  renameVersion,
  saveAllTemplate,
  saveImages,
  extractFile,
  renameBackupAllFile,
  getBackupAllFileData,
  getFilePath,
  selectDir,
};

