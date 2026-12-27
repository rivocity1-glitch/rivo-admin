import React, { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, Mail, RefreshCcw } from "lucide-react";
import { supabase } from "../../../lib/supabase";
import { getAdminAccess } from "../../../lib/adminAccess";

interface LoginProps {
  initialForgotMode?: boolean;
}

export function Login({ initialForgotMode = false }: LoginProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [forgotMode, setForgotMode] = useState(initialForgotMode);
  const [forgotEmail, setForgotEmail] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((prev) => prev - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!email || !password) {
      setErrorMessage("Please fill in all fields.");
      return;
    }

    try {
      setIsLoading(true);
      setErrorMessage("");
      setSuccessMessage("");

      // 1. Authenticate using Supabase Auth
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password: password,
      });

      if (authError) {
        throw authError;
      }

      if (!authData?.user) {
        throw new Error("Authentication failed. No user profile returned.");
      }

      // 2. Query the admin_users table to fetch user metadata and authorization permissions
      const adminData = await getAdminAccess(authData.user.id);

      // Cache the database-backed administrator access snapshot.
      localStorage.setItem("rivo_admin_session", JSON.stringify(adminData));
      window.location.assign("/");
    } catch (err: any) {
      console.error("Login authorization error:", err);
      setErrorMessage(err.message || "Authentication failed.");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleForgotPassword(e?: React.FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");

    if (isLoading || cooldown > 0) return;

    const cleanEmail = forgotEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage("Please enter a valid registered email address.");
      return;
    }

    try {
      setIsLoading(true);
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error && /rate limit|too many/i.test(error.message)) {
        throw new Error("Too many requests. Please wait a minute before trying again.");
      }
      if (error && /failed to fetch|network/i.test(error.message)) {
        throw new Error("Network error. Please check your connection and try again.");
      }

      // Generic non-enumerating success state.
      setSuccessMessage("If an account exists for these details, you'll receive a password reset email.");
      setCooldown(60);
    } catch (err: any) {
      setErrorMessage(err?.message || "Unable to send password reset email.");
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
          <h2 className="text-2xl font-bold text-[#0F172A]">
            {forgotMode ? "Forgot Password" : "Welcome to Rivo"}
          </h2>
          <p className="text-sm text-[#64748B] mt-1">
            {forgotMode
              ? "Enter your registered email address. We'll send you a secure link to reset your password."
              : "Admin Control Panel"}
          </p>
        </div>

        {errorMessage && (
          <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-600">
            {errorMessage}
          </div>
        )}

        {successMessage && (
          <div role="status" className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMessage}</span>
          </div>
        )}

        {forgotMode ? (
          <form onSubmit={handleForgotPassword} className="space-y-4">
            <div>
              <label htmlFor="admin-forgot-email" className="block text-xs font-semibold text-[#475569] uppercase tracking-wider mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#94A3B8]" />
                <input
                  id="admin-forgot-email"
                  type="email"
                  autoComplete="email"
                  required
                  disabled={isLoading}
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  placeholder="admin@rivo.com"
                  className="w-full h-10 pl-10 pr-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#0F172A] focus:outline-none focus:border-[#22C55E] focus:ring-2 focus:ring-[#22C55E]/10 focus:bg-white transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading || cooldown > 0}
              className="w-full h-10 mt-2 inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isLoading ? (
                <RefreshCcw className="w-4 h-4 animate-spin" />
              ) : cooldown > 0 ? (
                `Resend in ${cooldown}s`
              ) : (
                "Send Reset Link"
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setForgotMode(false);
                setErrorMessage("");
                setSuccessMessage("");
              }}
              className="w-full flex items-center justify-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] pt-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="admin-email" className="block text-xs font-semibold text-[#475569] uppercase tracking-wider mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#94A3B8]" />
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@rivo.com"
                  className="w-full h-10 pl-10 pr-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#0F172A] focus:outline-none focus:border-[#22C55E] focus:ring-2 focus:ring-[#22C55E]/10 focus:bg-white transition-all"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="admin-password" className="block text-xs font-semibold text-[#475569] uppercase tracking-wider">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode(true);
                    setErrorMessage("");
                    setSuccessMessage("");
                  }}
                  className="text-xs font-semibold text-[#16A34A] hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#94A3B8]" />
                <input
                  id="admin-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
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

            <button
              type="submit"
              disabled={isLoading}
              className="w-full h-10 mt-2 inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isLoading ? <RefreshCcw className="w-4 h-4 animate-spin" /> : "Sign In to Dashboard"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
