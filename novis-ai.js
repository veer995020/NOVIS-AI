/*
 * NOVIS AI API client.
 *
 * The access token lives only in this page's memory. The refresh token is an HttpOnly cookie that page scripts cannot
 * read; the browser sends it to the auth routes only. A request that gets 401 retries once after a refresh.
 * Set window.NOVIS_API_BASE before this file to change where the API is (default: /api/v1, same origin).
 */
(function (global) {
  'use strict';
  var BASE = global.NOVIS_API_BASE || '/api/v1';
  var accessToken = null;
  var refreshing = null;

  function ApiError(status, code, message, details, requestId) {
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.message = message;
    this.details = details;
    this.requestId = requestId;
  }
  ApiError.prototype = Object.create(Error.prototype);

  function raw(method, path, options) {
    var opts = options || {};
    var headers = {};
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.auth !== false && accessToken) headers['Authorization'] = 'Bearer ' + accessToken;
    if (opts.cookieAuth) headers['X-Requested-With'] = 'novis';
    return fetch(BASE + path, {
      method: method,
      headers: headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
        return { status: res.status, data: data };
      });
    });
  }

  function toError(res) {
    var err = (res.data && res.data.error) || {};
    var message = err.message || 'Something went wrong. Please try again.';
    if (err.details && err.details.length) {
      message = err.details.map(function (d) { return (d.field ? d.field + ': ' : '') + d.message; }).join(' ');
    }
    return new ApiError(res.status, err.code || 'HTTP_ERROR', message, err.details || null, err.request_id || null);
  }

  function refreshSession() {
    if (!refreshing) {
      refreshing = raw('POST', '/auth/refresh', { auth: false, cookieAuth: true })
        .then(function (res) {
          if (res.status === 200 && res.data) { accessToken = res.data.access_token; return true; }
          accessToken = null;
          return false;
        })
        .then(function (ok) { refreshing = null; return ok; }, function (e) { refreshing = null; throw e; });
    }
    return refreshing;
  }

  function call(method, path, body) {
    return raw(method, path, { body: body }).then(function (res) {
      if (res.status === 401) {
        return refreshSession().then(function (ok) {
          if (!ok) return res;
          return raw(method, path, { body: body });
        });
      }
      return res;
    }).then(function (res) {
      if (res.status >= 400) throw toError(res);
      return res.status === 204 ? null : res.data;
    });
  }

  var NovisApi = {
    /** Sign in. Resolves to { mfaRequired:false, user } or { mfaRequired:true, challenge }. */
    login: function (email, password, rememberMe) {
      return raw('POST', '/auth/login', { auth: false, body: { email: email, password: password, remember_me: !!rememberMe } })
        .then(function (res) {
          if (res.status >= 400) throw toError(res);
          if (res.status === 202) return { mfaRequired: true, challenge: res.data.challenge_token };
          accessToken = res.data.access_token;
          return { mfaRequired: false, user: res.data.user };
        });
    },
    /** Finish a sign-in that needed a six-digit or recovery code. */
    verifySecondFactor: function (challenge, code) {
      return raw('POST', '/auth/mfa/verify', { auth: false, body: { challenge_token: challenge, code: code } })
        .then(function (res) {
          if (res.status >= 400) throw toError(res);
          accessToken = res.data.access_token;
          return res.data.user;
        });
    },
    /** Restore a session from the refresh cookie after a page load. Rejects when there is none. */
    restore: function () {
      return refreshSession().then(function (ok) {
        if (!ok) throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Sign in to continue.', null, null);
        return true;
      });
    },
    hasSession: function () { return accessToken !== null; },
    getProfile: function () { return call('GET', '/users/me'); },
    patchProfile: function (fields) { return call('PATCH', '/users/me', fields); },
    getPreferences: function () { return call('GET', '/users/me/preferences'); },
    patchPreferences: function (prefs) { return call('PATCH', '/users/me/preferences', prefs); },
    deleteAccount: function (password) { return call('POST', '/users/me/delete', { password: password, confirmation: 'DELETE' }); },
    /** End this session. The server clears the refresh cookie in the same response. */
    logout: function () {
      return call('POST', '/auth/logout').catch(function () { return null; }).then(function () { accessToken = null; });
    },
    /** Forget the in-memory token, for example after the account is deleted. */
    forget: function () { accessToken = null; },
    ApiError: ApiError
  };
  global.NovisApi = NovisApi;
})(window);