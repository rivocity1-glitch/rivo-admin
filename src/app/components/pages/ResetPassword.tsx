import React, { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, RefreshCcw } from "lucide-react";
import { supabase } from "../../../lib/supabase";

interface ResetPasswordProps {
  onComplete: () => void;
  onRequestNewLink: () => void;
}

type RecoveryState = "checking" | "ready" | "invalid" | "success";

export function ResetPassword({ onComplete, onRequestNewLink }: ResetPasswordProps) {
  const [state, setState] = useState<RecoveryState>("checking");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let mounted = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === "PASSWORD_RECOVERY" && session) {
        setState("ready");
      }
    });

    const resolveSession = async () => {
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));

        const urlError = searchParams.get("error") || hashParams.get("error");
        if (urlError) {
          if (mounted) {
            setErrorMessage(
              searchParams.get("error_description") ||
                hashParams.get("error_description") ||
                "This password reset link is invalid or has expired. Please request a new link."
            );
            setState("invalid");
          }
          return;
        }

        const code = searchParams.get("code");
        if (code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          window.history.replaceState({}, "", window.location.pathname);
          if (error || !data.session) {
            if (mounted) setState("invalid");
            return;
          }
          if (mounted) setState("ready");
          return;
        }

        const accessToken = hashParams.get("access_token");
        const refreshToken = hashParams.get("refresh_token");
        const hashType = hashParams.get("type");
        if (accessToken && refreshToken && hashType === "recovery") {
          const { data, error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          window.history.replaceState({}, "", window.location.pathname);
          if (error || !data.session) {
            if (mounted) setState("invalid");
            return;
          }
          if (mounted) setState("ready");
          return;
        }

        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!mounted) return;
        setState((prev) => (prev === "ready" || session ? "ready" : "invalid"));
      } catch {
        if (mounted) setState("invalid");
      }
    };

    void resolveSession();

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage("");
    if (isLoading) return;

    if (password.length < 8) {
      setErrorMessage("Admin password must be at least 8 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage("The passwords do not match.");
      return;
    }

    try {
      setIsLoading(true);
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        if (/same password/i.test(error.message)) {
          throw new Error("Please choose a new password different from your previous password.");
        }
        if (/session|jwt|expired|not authenticated/i.test(error.message)) {
          setState("invalid");
          throw new Error("This password reset link is invalid or has expired. Please request a new link.");
        }
        throw error;
      }

      // Never auto-grant admin permissions during recovery. Clear any cached session and sign out.
      setPassword("");
      setConfirmPassword("");
      localStorage.removeItem("rivo_admin_session");
      await supabase.auth.signOut({ scope: "local" });
      setState("success");
    } catch (err: any) {
      setErrorMessage(err?.message || "Unable to update your password. Please try again.");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] px-4 w-full">
      <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-8 shadow-sm">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/20 text-[#22C55E] mb-3">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Reset Password</h1>
          <p className="text-sm text-[#64748B] mt-1">Create a new password for your RivoCity account.</p>
        </div>

        {state === "checking" ? (
          <div className="py-10 flex flex-col items-center gap-3">
            <div className="w-7 h-7 border-2 border-[#E2E8F0] border-t-[#22C55E] rounded-full animate-spin" />
            <p className="text-xs text-[#64748B]">Verifying recovery link…</p>
          </div>
        ) : state === "success" ? (
          <div className="space-y-5 text-center">
            <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#0F172A]">Password Updated</h2>
              <p className="text-xs text-[#64748B] mt-1.5 leading-relaxed">
                Your password has been updated successfully. You can now sign in with your new password.
              </p>
            </div>
            <button
              type="button"
              onClick={onComplete}
              className="w-full h-10 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Back to Sign In
            </button>
          </div>
        ) : state === "invalid" ? (
          <div className="space-y-5 text-center">
            <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 mx-auto flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#0F172A]">Link Invalid or Expired</h2>
              <p className="text-xs text-[#64748B] mt-1.5 leading-relaxed">
                {errorMessage || "This password reset link is invalid or has expired. Please request a new link."}
              </p>
            </div>
            <button
              type="button"
              onClick={onRequestNewLink}
              className="w-full h-10 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Request New Reset Link
            </button>
            <button
              type="button"
              onClick={onComplete}
              className="w-full flex items-center justify-center gap-1.5 text-xs text-[#64748B] hover:text-[#0F172A] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMessage && (
              <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-600">
                {errorMessage}
              </div>
            )}

            <div>
              <label htmlFor="admin-new-password" className="block text-xs font-semibold text-[#475569] uppercase tracking-wider mb-1.5">
                New Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#94A3B8]" />
                <input
                  id="admin-new-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  disabled={isLoading}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full h-10 pl-10 pr-10 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#0F172A] focus:outline-none focus:border-[#22C55E] focus:ring-2 focus:ring-[#22C55E]/10 focus:bg-white transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="admin-confirm-password" className="block text-xs font-semibold text-[#475569] uppercase tracking-wider mb-1.5">
                Confirm Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#94A3B8]" />
                <input
                  id="admin-confirm-password"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  disabled={isLoading}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm your new password"
                  className="w-full h-10 pl-10 pr-10 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#0F172A] focus:outline-none focus:border-[#22C55E] focus:ring-2 focus:ring-[#22C55E]/10 focus:bg-white transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((prev) => !prev)}
                  aria-label={showConfirm ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569] cursor-pointer"
                >
                  {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <p className="text-[11px] text-[#64748B]">
              Use at least 8 characters. Admin permissions are verified on sign-in after resetting your password.
            </p>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full h-10 mt-2 inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isLoading ? <RefreshCcw className="w-4 h-4 animate-spin" /> : "Update Password"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
