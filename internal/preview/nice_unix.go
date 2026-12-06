//go:build unix

package preview

import "syscall"

// lowerPriority raises a child's niceness. It is best effort: the child has
// already started, and a failure leaves it at normal priority.
func lowerPriority(pid, niceness int) {
	_ = syscall.Setpriority(syscall.PRIO_PROCESS, pid, niceness)
}
