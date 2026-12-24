//go:build windows

package handlers

import (
	"os/exec"
	"reflect"
	"testing"

	"golang.org/x/sys/windows"
)

func TestTaskkillCommandHidesConsole(t *testing.T) {
	cmd := taskkillCommand(12345)
	want := []string{"taskkill", "/T", "/F", "/PID", "12345"}
	if !reflect.DeepEqual(cmd.Args, want) {
		t.Fatalf("taskkill arguments = %q, want %q", cmd.Args, want)
	}
	if cmd.SysProcAttr == nil {
		t.Fatal("taskkill must configure Windows process attributes")
	}
	if !cmd.SysProcAttr.HideWindow {
		t.Error("taskkill must hide its window")
	}
	if cmd.SysProcAttr.CreationFlags&windows.CREATE_NO_WINDOW == 0 {
		t.Error("taskkill must not allocate a console")
	}
}

func TestKillProcessGroupBeforeStart(t *testing.T) {
	cmd := exec.Command("unused-process-not-started")
	killProcessGroup(cmd)
	if cmd.Process != nil || cmd.ProcessState != nil {
		t.Fatal("cleanup of an unstarted process must be a no-op")
	}
}
