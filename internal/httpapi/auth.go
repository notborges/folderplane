package httpapi

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"filecanvas/internal/auth"
)

func (s *server) cookieName() string {
	if s.transport.Secure() {
		return "__Host-folderplane_session"
	}
	return "folderplane_http_session"
}

func (s *server) setSession(w http.ResponseWriter, session auth.Session) {
	if session.Token == "" {
		return
	}
	http.SetCookie(w, &http.Cookie{Name: s.cookieName(), Value: session.Token, Path: "/", Secure: s.transport.Secure(), HttpOnly: true, SameSite: http.SameSiteStrictMode, Expires: session.ExpiresAt, MaxAge: max(1, int(time.Until(session.ExpiresAt).Seconds()))})
}

func (s *server) clearSession(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: s.cookieName(), Value: "", Path: "/", Secure: s.transport.Secure(), HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
}

func (s *server) requestSession(r *http.Request) (auth.Session, string, error) {
	if s.Auth == nil {
		return auth.Session{}, "", auth.ErrUnauthorized
	}
	origin, err := s.transport.RequestOrigin(r)
	if err != nil {
		return auth.Session{}, "", auth.ErrForbidden
	}
	cookie, err := r.Cookie(s.cookieName())
	if err != nil {
		return auth.Session{}, origin, auth.ErrUnauthorized
	}
	session, err := s.Auth.Session(r.Context(), cookie.Value, origin)
	return session, origin, err
}

func csrfValid(r *http.Request, session auth.Session) bool {
	if r.Method == "GET" || r.Method == "HEAD" || r.Method == "OPTIONS" {
		return true
	}
	return len(session.CSRF) == 43 && subtle.ConstantTimeCompare([]byte(session.CSRF), []byte(r.Header.Get("X-CSRF-Token"))) == 1
}

func (s *server) authenticated(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		session, _, err := s.requestSession(r)
		if err != nil {
			s.writeAuthError(w, r, err)
			return
		}
		if session.Kind != "full" {
			s.writeAuthError(w, r, auth.ErrUnauthorized)
			return
		}
		if !csrfValid(r, session) {
			s.writeAuthError(w, r, auth.ErrForbidden)
			return
		}
		// These lists refresh automatically even when the user does nothing.
		backgroundPoll := r.Method == "GET" && (r.URL.Path == "/api/v1/sources" || strings.HasPrefix(r.URL.Path, "/api/v1/operations"))
		if !backgroundPoll {
			if err := s.Auth.Touch(r.Context(), session.SessionID); err != nil {
				s.writeAuthError(w, r, err)
				return
			}
		}
		ctx, release := s.Auth.Bind(r.Context(), session)
		defer release()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (s *server) authContext(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		s.writeAuthError(w, r, auth.ErrForbidden)
		return
	}
	if s.Auth == nil {
		s.writeAuthError(w, r, auth.ErrUnauthorized)
		return
	}
	session, origin, err := s.requestSession(r)
	if err != nil {
		if !errors.Is(err, auth.ErrUnauthorized) {
			s.writeAuthError(w, r, err)
			return
		}
		if origin == "" {
			s.writeAuthError(w, r, auth.ErrForbidden)
			return
		}
		session, err = s.Auth.Preauth(r.Context(), origin, s.transport.ClientIP(r))
		if err != nil {
			s.writeAuthError(w, r, err)
			return
		}
		s.setSession(w, session)
	}
	policy, err := s.Auth.Policy(r.Context())
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	grants := map[string]string{}
	if session.Kind == "full" {
		grants, err = s.Auth.Grants(auth.WithIdentity(r.Context(), session.Identity), session.User.ID)
		if err != nil {
			s.writeAuthError(w, r, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"session": session, "grants": grants, "mfaPolicy": policy, "encrypted": s.transport.Secure()})
}

func (s *server) sessionActivity(w http.ResponseWriter, r *http.Request) {
	session, err := s.Auth.Current(r.Context())
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	cookie, err := r.Cookie(s.cookieName())
	if err != nil {
		s.writeAuthError(w, r, auth.ErrUnauthorized)
		return
	}
	session.Token = cookie.Value
	s.setSession(w, session)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) authAction(w http.ResponseWriter, r *http.Request) {
	session, origin, err := s.requestSession(r)
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	if !csrfValid(r, session) {
		s.writeAuthError(w, r, auth.ErrForbidden)
		return
	}
	var request struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Code     string `json:"code"`
		Token    string `json:"token"`
	}
	if !readJSONBody(w, r, &request, 8192, bodyMessages{contentType: "Send application/json.", tooLarge: "Authentication input is too large.", invalid: "Check the authentication fields."}) {
		return
	}
	client := s.transport.ClientIP(r)
	account := request.Username
	if session.User.ID != "" {
		account = session.User.Username
	}
	if r.PathValue("action") == "activate" {
		sum := sha256.Sum256([]byte(request.Token))
		account = "activation:" + hex.EncodeToString(sum[:])
	}
	if r.PathValue("action") != "logout" {
		if err = s.Auth.Limit(r.Context(), client, account); err != nil {
			s.writeAuthError(w, r, err)
			return
		}
	}
	ctx := auth.WithIdentity(r.Context(), session.Identity)
	var next auth.Session
	switch r.PathValue("action") {
	case "login":
		if session.Kind != "preauth" {
			err = auth.ErrForbidden
			break
		}
		next, err = s.Auth.Login(ctx, request.Username, request.Password, origin)
	case "activate":
		if session.Kind != "preauth" {
			err = auth.ErrForbidden
			break
		}
		next, err = s.Auth.Activate(ctx, request.Token, request.Password, origin)
	case "mfa":
		if session.Kind != "mfa" {
			err = auth.ErrForbidden
			break
		}
		next, err = s.Auth.CompleteMFA(ctx, request.Code, origin)
	case "reauthenticate":
		next, err = s.Auth.Reauthenticate(ctx, request.Password, request.Code)
	case "logout":
		err = s.Auth.Logout(ctx)
		if err == nil {
			s.clearSession(w)
			w.WriteHeader(http.StatusNoContent)
			return
		}
	default:
		http.NotFound(w, r)
		return
	}
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	s.setSession(w, next)
	writeJSON(w, http.StatusOK, map[string]any{"session": next})
}

func (s *server) factorAction(w http.ResponseWriter, r *http.Request) {
	session, origin, err := s.requestSession(r)
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	if !csrfValid(r, session) {
		s.writeAuthError(w, r, auth.ErrForbidden)
		return
	}
	ctx := auth.WithIdentity(r.Context(), session.Identity)
	var request struct {
		Code string `json:"code"`
	}
	if !readJSONBody(w, r, &request, 1024, bodyMessages{contentType: "Send application/json.", tooLarge: "Authentication input is too large.", invalid: "Check the authentication fields."}) {
		return
	}
	switch r.PathValue("action") {
	case "start":
		secret, uri, err := s.Auth.StartFactor(ctx)
		if err != nil {
			s.writeAuthError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"secret": secret, "uri": uri})
	case "confirm":
		next, codes, err := s.Auth.ConfirmFactor(ctx, request.Code, origin)
		if err != nil {
			s.writeAuthError(w, r, err)
			return
		}
		s.setSession(w, next)
		writeJSON(w, http.StatusOK, map[string]any{"session": next, "codes": codes})
	case "remove":
		if err := s.Auth.RemoveFactor(ctx); err != nil {
			s.writeAuthError(w, r, err)
			return
		}
		s.clearSession(w)
		w.WriteHeader(http.StatusNoContent)
	case "recovery-codes":
		codes, err := s.Auth.RecoveryCodes(ctx)
		if err != nil {
			s.writeAuthError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"codes": codes})
	default:
		http.NotFound(w, r)
	}
}

func (s *server) changePassword(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Password string `json:"password"`
	}
	if !readOperation(w, r, &request) {
		return
	}
	if err := s.Auth.ChangePassword(r.Context(), request.Password); err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	s.clearSession(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) listSessions(w http.ResponseWriter, r *http.Request) {
	sessions, err := s.Auth.Sessions(r.Context())
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sessions": sessions})
}

func (s *server) revokeSession(w http.ResponseWriter, r *http.Request) {
	if err := s.Auth.RevokeSession(r.Context(), r.PathValue("id")); err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) writeAuthError(w http.ResponseWriter, r *http.Request, err error) {
	status, code, message := http.StatusInternalServerError, "auth_unavailable", "Authentication is temporarily unavailable."
	switch {
	case errors.Is(err, auth.ErrCredentials):
		status, code, message = 401, "invalid_credentials", "The credentials could not be verified."
	case errors.Is(err, auth.ErrUnauthorized):
		status, code, message = 401, "sign_in_required", "Sign in to continue."
	case errors.Is(err, auth.ErrForbidden):
		status, code, message = 403, "forbidden", "This action is not permitted."
	case errors.Is(err, auth.ErrNotFound):
		status, code, message = 404, "not_found", "This item is not available."
	case errors.Is(err, auth.ErrFresh):
		status, code, message = 403, "reauthentication_required", err.Error()
	case errors.Is(err, auth.ErrThrottled):
		status, code, message = 429, "auth_throttled", err.Error()
		w.Header().Set("Retry-After", strconv.Itoa(60))
	case errors.Is(err, auth.ErrPassword):
		status, code, message = 400, "password_policy", err.Error()
	case errors.Is(err, auth.ErrLastAdmin):
		status, code, message = 409, "last_admin", err.Error()
	case errors.Is(err, auth.ErrConflict):
		status, code, message = 409, "account_conflict", err.Error()
	default:
		s.logger.ErrorContext(r.Context(), "authentication operation failed", "path", r.URL.Path)
	}
	writeError(w, status, code, message)
}
