package httpapi

import (
	"filecanvas/internal/files"
	"net/http"
	"strconv"
)

func (s *server) adminRoutes(mux *http.ServeMux) {
	register := func(pattern string, handler http.HandlerFunc) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if err := s.Auth.RequireAdmin(r.Context()); err != nil {
				s.writeAuthError(w, r, err)
				return
			}
			handler(w, r)
		})
	}
	register("GET /api/v1/admin/users", s.listUsers)
	register("POST /api/v1/admin/users", s.createUser)
	register("PUT /api/v1/admin/users/{id}", s.updateUser)
	register("POST /api/v1/admin/users/{id}/{action}", s.userAction)
	register("GET /api/v1/admin/users/{id}/grants", s.listGrants)
	register("PUT /api/v1/admin/users/{id}/grants/{source}", s.setGrant)
	register("GET /api/v1/admin/policy", s.getMFAPolicy)
	register("PUT /api/v1/admin/policy", s.setMFAPolicy)
	register("GET /api/v1/admin/sources", s.adminSources)
	register("GET /api/v1/admin/activity", s.securityEvents)
}

func (s *server) listUsers(w http.ResponseWriter, r *http.Request) {
	users, err := s.Auth.Users(r.Context())
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": users})
}

func (s *server) createUser(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Username string `json:"username"`
		Role     string `json:"role"`
	}
	if !readOperation(w, r, &request) {
		return
	}
	user, token, err := s.Auth.CreateAccount(r.Context(), request.Username, request.Role)
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"user": user, "activation": token})
}

func (s *server) updateUser(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Role     string `json:"role"`
		Disabled *bool  `json:"disabled"`
	}
	if !readOperation(w, r, &request) {
		return
	}
	if request.Disabled == nil {
		writeError(w, 400, "invalid_body", "Specify both role and disabled.")
		return
	}
	if err := s.Auth.UpdateAccount(r.Context(), r.PathValue("id"), request.Role, *request.Disabled); err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) userAction(w http.ResponseWriter, r *http.Request) {
	var request struct{}
	if !readOperation(w, r, &request) {
		return
	}
	switch r.PathValue("action") {
	case "reset":
		token, err := s.Auth.ResetAccount(r.Context(), r.PathValue("id"))
		if err != nil {
			s.writeAuthError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"activation": token})
	case "revoke":
		if err := s.Auth.RevokeUser(r.Context(), r.PathValue("id")); err != nil {
			s.writeAuthError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.NotFound(w, r)
	}
}

func (s *server) listGrants(w http.ResponseWriter, r *http.Request) {
	grants, err := s.Auth.Grants(r.Context(), r.PathValue("id"))
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"grants": grants})
}

func (s *server) setGrant(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Permission string `json:"permission"`
	}
	if !readOperation(w, r, &request) {
		return
	}
	if err := s.Auth.SetGrant(r.Context(), r.PathValue("id"), r.PathValue("source"), request.Permission); err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) getMFAPolicy(w http.ResponseWriter, r *http.Request) {
	policy, err := s.Auth.Policy(r.Context())
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"policy": policy})
}

func (s *server) setMFAPolicy(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Policy string `json:"policy"`
	}
	if !readOperation(w, r, &request) {
		return
	}
	if err := s.Auth.SetPolicy(r.Context(), request.Policy); err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	s.clearSession(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) adminSources(w http.ResponseWriter, r *http.Request) {
	if s.SourceStatus == nil {
		writeJSON(w, http.StatusOK, map[string]any{"sources": []files.Source{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sources": s.SourceStatus.Sources(r.Context())})
}

func (s *server) securityEvents(w http.ResponseWriter, r *http.Request) {
	before, err := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	if r.URL.Query().Get("before") != "" && (err != nil || before < 0) {
		writeError(w, 400, "invalid_cursor", "The activity cursor is invalid.")
		return
	}
	events, err := s.Auth.Events(r.Context(), before)
	if err != nil {
		s.writeAuthError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": events})
}
