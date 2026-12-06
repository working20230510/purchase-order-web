(function (global) {
  'use strict';

  var LS_CONFIG_KEY = 'pom_web_github_config_v1';
  var LS_LAST_REMOTE_KEY = 'pom_web_last_remote_backup';

  function getDefaultConfig() {
    return {
      repo: '',
      branch: 'main',
      folder: 'db_backups',
      token: '',
      apiBase: 'https://api.github.com'
    };
  }

  function loadConfig() {
    var def = getDefaultConfig();
    if (typeof localStorage === 'undefined') return def;
    try {
      var raw = localStorage.getItem(LS_CONFIG_KEY);
      if (!raw) return def;
      var parsed = JSON.parse(raw);
      return {
        repo: String(parsed.repo || '').trim(),
        branch: String(parsed.branch || 'main').trim() || 'main',
        folder: String(parsed.folder || 'db_backups').trim() || 'db_backups',
        token: String(parsed.token || '').trim(),
        apiBase: String(parsed.apiBase || 'https://api.github.com').trim().replace(/\/+$/, '') || 'https://api.github.com'
      };
    } catch (e) {
      return def;
    }
  }

  function saveConfig(cfg) {
    var merged = {
      repo: String((cfg && cfg.repo) || '').trim(),
      branch: String((cfg && cfg.branch) || 'main').trim() || 'main',
      folder: String((cfg && cfg.folder) || 'db_backups').trim() || 'db_backups',
      token: String((cfg && cfg.token) || '').trim(),
      apiBase: String((cfg && cfg.apiBase) || 'https://api.github.com').trim().replace(/\/+$/, '') || 'https://api.github.com'
    };
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_CONFIG_KEY, JSON.stringify(merged));
    }
    return merged;
  }

  function isConfigured(cfg) {
    var c = cfg || loadConfig();
    return !!(c.repo && c.token);
  }

  function getLastLoadedRemoteName() {
    if (typeof localStorage === 'undefined') return '';
    return localStorage.getItem(LS_LAST_REMOTE_KEY) || '';
  }

  function setLastLoadedRemoteName(name) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_LAST_REMOTE_KEY, name || '');
    }
  }

  function parseRepo(repoInput) {
    var raw = String(repoInput || '').trim().replace(/\/+$/, '');
    if (raw.slice(-4).toLowerCase() === '.git') raw = raw.slice(0, -4);
    var idx = raw.indexOf('github.com/');
    if (idx >= 0) raw = raw.slice(idx + 'github.com/'.length);
    var parts = raw.split('/').filter(Boolean);
    if (parts.length < 2) throw new Error('仓库格式不正确，请填写「用户名/仓库名」');
    return { owner: parts[0], repo: parts[1] };
  }

  function quotePath(pathStr) {
    return String(pathStr || '').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  }

  function parseTimestamp(filename) {
    var m = String(filename || '').match(/(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
    if (!m) return '-';
    return m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5] + ':' + m[6];
  }

  function uint8ToBase64(bytes) {
    var chunkSize = 0x8000;
    var parts = [];
    for (var i = 0; i < bytes.length; i += chunkSize) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
    }
    return btoa(parts.join(''));
  }

  function headersFor(token, accept) {
    return {
      'Authorization': 'Bearer ' + token,
      'Accept': accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }

  function ghError(status, bodyText) {
    var msg = '';
    try {
      var parsed = JSON.parse(bodyText);
      msg = parsed.message || '';
    } catch (e) {
      msg = (bodyText || '').slice(0, 160);
    }
    if (status === 401) return new Error('GitHub 认证失败 (401)：Token 无效或已过期');
    if (status === 403) return new Error('GitHub 权限不足或请求受限 (403)：' + (msg || '请检查 Token 权限'));
    if (status === 404) return new Error('GitHub 目标不存在 (404)：请检查仓库、分支或目录。' + msg);
    return new Error('GitHub 接口错误 (' + status + ')：' + msg);
  }

  function testConnection(cfg) {
    var c = cfg || loadConfig();
    var pr = parseRepo(c.repo);
    if (!c.token) return Promise.reject(new Error('请填写 GitHub Token (PAT)'));
    var base = c.apiBase;
    var hdrs = headersFor(c.token);

    return fetch(base + '/repos/' + pr.owner + '/' + pr.repo, { headers: hdrs })
      .then(function (resp) {
        return resp.text().then(function (txt) {
          if (!resp.ok) throw ghError(resp.status, txt);
          return JSON.parse(txt);
        });
      })
      .then(function (repoInfo) {
        if (repoInfo.permissions && repoInfo.permissions.push === false) {
          throw new Error('当前 Token 对该仓库没有写入权限（push=false）');
        }
        return fetch(base + '/repos/' + pr.owner + '/' + pr.repo + '/branches/' + encodeURIComponent(c.branch), { headers: hdrs })
          .then(function (brResp) {
            var branchNote = '分支「' + c.branch + '」已就绪';
            if (brResp.status === 404) {
              if (Number(repoInfo.size || 0) === 0) {
                branchNote = '仓库当前为空，首次上传会自动创建分支「' + c.branch + '」';
              } else {
                throw new Error('分支「' + c.branch + '」不存在（默认分支为「' + (repoInfo.default_branch || 'main') + '」）');
              }
            } else if (!brResp.ok) {
              return brResp.text().then(function (t) { throw ghError(brResp.status, t); });
            }
            var vis = repoInfo.private ? '私有仓库 (Private)' : '⚠️ 公开仓库 (Public，强烈建议改为 Private！)';
            return 'GitHub 连接成功！\n仓库：' + pr.owner + '/' + pr.repo + '\n可见性：' + vis + '\n状态：' + branchNote;
          });
      });
  }

  function parseDateKey(filename) {
    var m = String(filename || '').match(/(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
    if (!m) return '';
    return m[1] + '-' + m[2] + '-' + m[3];
  }

  function listDirectory(cfg, folderOverride) {
    var c = cfg || loadConfig();
    var pr = parseRepo(c.repo);
    if (!c.token) return Promise.reject(new Error('请先在云端设置中填写 GitHub Token'));
    var rawFolder = (folderOverride !== undefined && folderOverride !== null) ? folderOverride : c.folder;
    var folder = String(rawFolder || '').replace(/^\/+|\/+$/g, '');
    var qPath = quotePath(folder);
    var pathPart = qPath ? ('/contents/' + qPath) : '/contents';
    var url = c.apiBase + '/repos/' + pr.owner + '/' + pr.repo + pathPart + '?ref=' + encodeURIComponent(c.branch);

    return fetch(url, { headers: headersFor(c.token), cache: 'no-store' })
      .then(function (resp) {
        if (resp.status === 404) return { folder: folder, entries: [] };
        return resp.text().then(function (txt) {
          if (!resp.ok) throw ghError(resp.status, txt);
          var arr = JSON.parse(txt);
          if (!Array.isArray(arr)) return { folder: folder, entries: [] };
          var dirs = [];
          var files = [];
          arr.forEach(function (it) {
            var name = it.name || '';
            if (it.type === 'dir') {
              dirs.push({
                isDir: true,
                name: '📁 ' + name,
                rawName: name,
                remoteId: it.path || name,
                sha: it.sha || '',
                size: 0,
                sizeDisplay: '目录',
                displayTime: '📁 子目录',
                dateKey: ''
              });
            } else if (it.type === 'file' && /\.(db\.gz|db)$/i.test(name)) {
              files.push({
                isDir: false,
                name: name,
                rawName: name,
                remoteId: it.path || name,
                sha: it.sha || '',
                size: Number(it.size || 0),
                sizeDisplay: global.PomDb.formatSize(it.size || 0),
                displayTime: parseTimestamp(name),
                dateKey: parseDateKey(name)
              });
            }
          });
          dirs.sort(function (a, b) { return a.rawName.localeCompare(b.rawName); });
          files.sort(function (a, b) { return b.rawName.localeCompare(a.rawName); });
          var combined = dirs.concat(files);
          combined.forEach(function (it, i) { it.index = i + 1; });
          return { folder: folder, entries: combined };
        });
      });
  }

  function listBackups(cfg, folderOverride) {
    return listDirectory(cfg, folderOverride).then(function (res) {
      return res.entries.filter(function (x) { return !x.isDir; });
    });
  }

  function restoreBackup(item, cfg) {
    var c = cfg || loadConfig();
    var pr = parseRepo(c.repo);
    var url = item.sha
      ? (c.apiBase + '/repos/' + pr.owner + '/' + pr.repo + '/git/blobs/' + item.sha)
      : (c.apiBase + '/repos/' + pr.owner + '/' + pr.repo + '/contents/' + quotePath(item.remoteId) + '?ref=' + encodeURIComponent(c.branch));

    return fetch(url, { headers: headersFor(c.token, 'application/vnd.github.raw'), cache: 'no-store' })
      .then(function (resp) {
        if (!resp.ok) return resp.text().then(function (t) { throw ghError(resp.status, t); });
        return resp.arrayBuffer();
      })
      .then(function (buf) {
        return global.PomDb.replaceDatabaseFromBytes(new Uint8Array(buf));
      })
      .then(function (res) {
        setLastLoadedRemoteName(item.name);
        return res;
      });
  }

  function checkNewerCloudBackup(cfg) {
    var lastLoaded = getLastLoadedRemoteName();
    return listBackups(cfg).then(function (list) {
      if (!list.length) return { hasNewer: false, latestName: '' };
      var latest = list[0].name;
      if (lastLoaded && latest > lastLoaded) {
        return { hasNewer: true, latestName: latest, lastLoadedName: lastLoaded };
      }
      return { hasNewer: false, latestName: latest };
    });
  }

  function uploadBackup(cfg, note) {
    var c = cfg || loadConfig();
    var pr = parseRepo(c.repo);
    if (!c.token) return Promise.reject(new Error('请先配置 GitHub Token'));
    var summary = global.PomDb.getDbSummary();
    return global.PomDb.exportDbGzBytes().then(function (gzBytes) {
      if (gzBytes.length > 95 * 1024 * 1024) {
        throw new Error('压缩后超过 GitHub 单文件上传限制');
      }

      var filename = 'purchase_orders_' + global.PomDb.nowStamp() + '.db.gz';
      var folder = String(c.folder || 'db_backups').replace(/^\/+|\/+$/g, '');
      var remotePath = folder ? (folder + '/' + filename) : filename;
      var commitMsg = 'Web Backup ' + filename + ' (PO:' + summary.poCount + ', Outbound:' + summary.obCount + ')';
      if (note && note.trim()) commitMsg += ' - ' + note.trim();

      var hdrs = headersFor(c.token);
      hdrs['Content-Type'] = 'application/json; charset=utf-8';

      return fetch(c.apiBase + '/repos/' + pr.owner + '/' + pr.repo + '/contents/' + quotePath(remotePath), {
        method: 'PUT',
        headers: hdrs,
        body: JSON.stringify({
          message: commitMsg,
          content: uint8ToBase64(gzBytes),
          branch: c.branch
        })
      }).then(function (resp) {
        return resp.text().then(function (txt) {
          if (!resp.ok) throw ghError(resp.status, txt);
          setLastLoadedRemoteName(filename);
          return {
            filename: filename,
            remotePath: remotePath,
            compressedSize: gzBytes.length,
            poCount: summary.poCount,
            obCount: summary.obCount
          };
        });
      });
    });
  }

  function deleteBackup(item, cfg) {
    var c = cfg || loadConfig();
    var pr = parseRepo(c.repo);
    if (!item.sha) return Promise.reject(new Error('缺少文件 SHA，无法删除'));
    var hdrs = headersFor(c.token);
    hdrs['Content-Type'] = 'application/json; charset=utf-8';
    return fetch(c.apiBase + '/repos/' + pr.owner + '/' + pr.repo + '/contents/' + quotePath(item.remoteId), {
      method: 'DELETE',
      headers: hdrs,
      body: JSON.stringify({
        message: 'Delete backup ' + item.name,
        sha: item.sha,
        branch: c.branch
      })
    }).then(function (resp) {
      return resp.text().then(function (txt) {
        if (!resp.ok) throw ghError(resp.status, txt);
      });
    });
  }

  global.PomCloud = {
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    isConfigured: isConfigured,
    getLastLoadedRemoteName: getLastLoadedRemoteName,
    setLastLoadedRemoteName: setLastLoadedRemoteName,
    testConnection: testConnection,
    listDirectory: listDirectory,
    listBackups: listBackups,
    restoreBackup: restoreBackup,
    checkNewerCloudBackup: checkNewerCloudBackup,
    uploadBackup: uploadBackup,
    deleteBackup: deleteBackup
  };
})(typeof window !== 'undefined' ? window : globalThis);
