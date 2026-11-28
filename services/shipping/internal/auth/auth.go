// Package auth checks the login tokens the users service signs.
package auth

import (
	"errors"
	"net/http"
	"strings"

	"github.com/golang-jwt/jwt/v5"
)

const issuer = "octobazaar-users"

type User struct {
	ID    string
	Email string
	Name  string
	Role  string
}

type claims struct {
	Email string `json:"email"`
	Name  string `json:"name"`
	Role  string `json:"role"`
	jwt.RegisteredClaims
}

var (
	ErrNoToken  = errors.New("no login token")
	ErrBadToken = errors.New("login token is not valid")
)

type Verifier struct {
	secret []byte
	parser *jwt.Parser
}

func NewVerifier(secret string) *Verifier {
	return &Verifier{
		secret: []byte(secret),
		parser: jwt.NewParser(
			jwt.WithValidMethods([]string{"HS256"}),
			jwt.WithIssuer(issuer),
			jwt.WithExpirationRequired(),
		),
	}
}

// UserFrom reads the Bearer token from the request and checks its signature, issuer and expiry.
func (v *Verifier) UserFrom(r *http.Request) (User, error) {
	header := r.Header.Get("Authorization")
	token, found := strings.CutPrefix(header, "Bearer ")
	// "Bearer " with only spaces after it carries no token, so it counts as none.
	token = strings.TrimSpace(token)
	if !found || token == "" {
		return User{}, ErrNoToken
	}

	var c claims
	_, err := v.parser.ParseWithClaims(token, &c, func(*jwt.Token) (any, error) {
		return v.secret, nil
	})
	if err != nil {
		return User{}, ErrBadToken
	}
	return User{ID: c.Subject, Email: c.Email, Name: c.Name, Role: c.Role}, nil
}
