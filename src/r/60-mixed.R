# ---- 線性混合模型（lmerTest::lmer；固定效果以 Satterthwaite 自由度檢定） ----

# 固定效果的公式右邊。inter："none" 只有主效果；"factors" 因子之間的完全因子設計；"all2" 所有二因子交互作用
pu_mixed_rhs <- function(cs, fs, inter) {
  if (identical(inter, "all2") && length(c(cs, fs)) > 1) return(sprintf("(%s)^2", paste(c(cs, fs), collapse = " + ")))
  parts <- cs
  if (length(fs)) parts <- c(parts, if (identical(inter, "factors") && length(fs) > 1) paste(fs, collapse = " * ") else fs)
  if (length(parts)) paste(parts, collapse = " + ") else "1"
}

# 效果名稱（v1:v2）換回變數名稱
pu_term_label <- function(tn, back) {
  if (tn == "(Intercept)") return("Intercept")
  paste(vapply(strsplit(tn, ":", fixed = TRUE)[[1]], function(x) if (x %in% names(back)) back[[x]] else x, ""), collapse = " ✻ ")
}

# 係數名稱（v1_L2:v3）換成「變數: 類別 – 參照類別」；levs：安全名稱 -> 原本的類別標籤（最後一個是參照組）
pu_coef_label <- function(tn, back, levs) {
  if (tn == "(Intercept)") return("Intercept")
  paste(vapply(strsplit(tn, ":", fixed = TRUE)[[1]], function(x) {
    m <- regmatches(x, regexec("^(v[0-9]+)_L([0-9]+)$", x))[[1]]
    if (length(m) == 3 && !is.null(levs[[m[2]]])) {
      lv <- levs[[m[2]]]
      sprintf("%s: %s – %s", back[[m[2]]], lv[as.integer(m[3])], attr(lv, "ref"))
    } else if (x %in% names(back)) back[[x]] else x
  }, ""), collapse = " ✻ ")
}

# 把因子的類別改成 _L1、_L2…（係數名稱才能可靠地還原），並設定對比。
# ref："last"／"first" 為指標對比的參照組；sum = TRUE 改用偏差對比（Type III 檢定用）
pu_code_factor <- function(f, ref = "last", sum = FALSE) {
  f <- droplevels(f)
  nl <- nlevels(f)
  if (nl < 2) stop("must have 2 or more levels", call. = FALSE)
  lv <- levels(f)
  levels(f) <- paste0("_L", seq_len(nl))
  base <- if (identical(ref, "first")) 1L else nl
  stats::contrasts(f) <- if (sum) stats::contr.sum(nl) else stats::contr.treatment(levels(f), base = base)
  attr(lv, "ref") <- lv[base]
  list(f = f, levels = lv)
}

# SPSS 的資訊準則：REML 時只計共變數參數的個數，且以 n - p 取代 n
pu_spss_ic <- function(ll, ncov, pfix, n, reml) {
  d <- if (reml) ncov else ncov + pfix
  list(aic = -2 * ll + 2 * d, bic = -2 * ll + d * log(if (reml) n - pfix else n))
}

pu_an_mixed <- function(data, dep, cluster, covs = character(0), factors = character(0), slopes = character(0), cluster2 = NULL,
                        inter = "none", repeated = NULL, covtype = "none", reml = TRUE, ci = FALSE, ciWidth = 95, icc = TRUE) {
  covs <- as.character(covs); factors <- as.character(factors); slopes <- intersect(as.character(slopes), covs)
  has2 <- !is.null(cluster2) && length(cluster2) == 1 && nzchar(cluster2) && !identical(cluster2, cluster)
  has_rep <- !is.null(repeated) && length(repeated) == 1 && nzchar(repeated) && !identical(covtype, "none")
  used <- unique(c(dep, cluster, covs, factors, if (has2) cluster2, if (has_rep) repeated))
  d <- data[stats::complete.cases(data[, used, drop = FALSE]), used, drop = FALSE]
  n <- nrow(d)
  safe <- stats::setNames(paste0("v", seq_along(used)), used)
  back <- stats::setNames(names(safe), unname(safe))
  names(d) <- unname(safe[names(d)])
  d[[safe[[cluster]]]] <- droplevels(as.factor(d[[safe[[cluster]]]]))
  if (has2) d[[safe[[cluster2]]]] <- droplevels(as.factor(d[[safe[[cluster2]]]]))
  ngrp <- nlevels(d[[safe[[cluster]]]])
  if (ngrp < 2 || ngrp >= n) stop("PU_MIXEDGROUPS", call. = FALSE)
  tindex <- if (has_rep) as.integer(droplevels(as.factor(d[[safe[[repeated]]]]))) else NULL
  # 兩份資料：指標對比（參數估計；最後一組為參照，與 SPSS 相同）與偏差對比（Type III 檢定）
  d_trt <- d; d_sum <- d; levs <- list()
  for (f in factors) {
    sf <- safe[[f]]
    a <- pu_code_factor(d[[sf]], "last", FALSE)
    d_trt[[sf]] <- a$f; levs[[sf]] <- a$levels
    d_sum[[sf]] <- pu_code_factor(d[[sf]], "last", TRUE)$f
  }
  rhs <- pu_mixed_rhs(unname(safe[covs]), unname(safe[factors]), inter)
  alpha <- 1 - ciWidth / 100
  items <- list()
  info_tbl <- function(rows) pu_tbl("info", "Model Info", list(pu_col("k", "", "text"), pu_col("v", "", "text")), rows,
    "AIC and BIC follow the SPSS definitions (with REML only the covariance parameters are counted)")
  f3 <- function(x) formatC(x, digits = 3, format = "f")
  est <- if (isTRUE(reml)) "Restricted maximum likelihood (REML)" else "Maximum likelihood (ML)"
  fixed_tbl <- function(co_rows, note = character(0)) {
    cols <- list(pu_col("term", "", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"), pu_col("df", "df"), pu_col("t", "t"), pu_col("p", "p", "number", "zto,pvalue"))
    if (isTRUE(ci)) cols <- c(cols[1:3], pu_ci_cols(ciWidth), cols[4:6])
    pu_tbl("fixed", "Fixed Effects Parameter Estimates", cols, lapply(co_rows, function(r) {
      row <- list(pu_coef_label(r$term, back, levs), r$b, r$se)
      if (isTRUE(ci)) { h <- stats::qt(1 - alpha / 2, r$df) * r$se; row <- c(row, list(r$b - h, r$b + h)) }
      c(row, list(r$df, r$t, r$p))
    }), c(note, if (length(factors)) "Categorical predictors use indicator contrasts: each level is compared with the last level (reference)" else character(0)))
  }

  if (has_rep) {
    # 重複量數的殘差共變數結構（SPSS MIXED 的 REPEATED 子指令）：以 nlme::gls 估計，不另加隨機效果
    subj <- safe[[cluster]]
    key <- paste(d[[subj]], tindex, sep = "\r")
    if (anyDuplicated(key)) stop("PU_REPDUP", call. = FALSE)
    nt <- max(tindex)
    for (nm in c("d_trt", "d_sum")) {
      dd <- get(nm); dd$.t <- tindex; dd$.tf <- factor(tindex)
      o <- order(dd[[subj]], dd$.t); dd <- dd[o, , drop = FALSE]
      assign(nm, dd)
    }
    cform <- stats::as.formula(sprintf("~ .t | %s", subj))
    cor <- switch(covtype,
      cs = nlme::corCompSymm(form = stats::as.formula(sprintf("~ 1 | %s", subj))),
      ar1 = nlme::corAR1(form = cform),
      un = nlme::corSymm(form = cform),
      stop("PU_BADMETHOD", call. = FALSE))
    fml <- stats::as.formula(sprintf("%s ~ %s", safe[[dep]], rhs))
    fit <- function(dd) {
      args <- list(model = fml, data = dd, correlation = cor, method = if (isTRUE(reml)) "REML" else "ML")
      if (covtype == "un") args$weights <- nlme::varIdent(form = ~ 1 | .tf)
      do.call(nlme::gls, args)
    }
    m <- fit(d_trt)
    ma <- if (length(factors)) fit(d_sum) else m
    tt <- summary(m)$tTable
    pfix <- nrow(tt)
    ncov <- switch(covtype, cs = 2, ar1 = 2, un = nt * (nt + 1) / 2)
    ll <- as.numeric(stats::logLik(m))
    ic <- pu_spss_ic(ll, ncov, pfix, n, isTRUE(reml))
    clab <- c(cs = "Compound symmetry", ar1 = "First-order autoregressive AR(1)", un = "Unstructured")[[covtype]]
    items[[1]] <- info_tbl(list(
      list("Estimation", est), list("Number of observations", format(n)), list(sprintf("Number of subjects (%s)", cluster), format(ngrp)),
      list(sprintf("Repeated measures (%s)", repeated), format(nt)), list("Repeated covariance type", clab),
      list("-2 Log Likelihood", f3(-2 * ll)), list("AIC", f3(ic$aic)), list("BIC", f3(ic$bic))))
    an <- as.data.frame(stats::anova(ma, type = "marginal"))
    an <- an[rownames(an) != "(Intercept)", , drop = FALSE]
    dfr <- n - pfix
    if (nrow(an)) items[[length(items) + 1]] <- pu_tbl("anova", "Fixed Effects Omnibus Tests", list(
      pu_col("term", "", "text"), pu_col("F", "F"), pu_col("df1", "Num df", "integer"), pu_col("df2", "Den df"), pu_col("p", "p", "number", "zto,pvalue")),
      lapply(seq_len(nrow(an)), function(i) list(pu_term_label(rownames(an)[i], back), an[i, "F-value"], an[i, "numDF"], dfr, an[i, "p-value"])),
      "Denominator degrees of freedom are the residual degrees of freedom (n - p); SPSS uses the Satterthwaite approximation")
    items[[length(items) + 1]] <- fixed_tbl(lapply(seq_len(nrow(tt)), function(i) list(term = rownames(tt)[i], b = tt[i, "Value"], se = tt[i, "Std.Error"], df = dfr, t = tt[i, "t-value"], p = tt[i, "p-value"])))
    s2 <- m$sigma^2
    rho <- as.numeric(stats::coef(m$modelStruct$corStruct, unconstrained = FALSE))
    rows <- if (covtype == "cs") list(list("CS diagonal offset", s2 * (1 - rho)), list("CS covariance", s2 * rho))
            else if (covtype == "ar1") list(list("AR1 diagonal", s2), list("AR1 rho", rho))
            else {
              cnt <- table(d_trt[[subj]])
              full <- names(cnt)[cnt == nt]
              if (!length(full)) list() else {
                V <- as.matrix(unclass(nlme::getVarCov(m, individual = full[1])))
                out <- list()
                for (i in seq_len(nt)) for (j in seq_len(i)) out[[length(out) + 1]] <- list(sprintf("UN (%d,%d)", i, j), V[i, j])
                out
              }
            }
    if (length(rows)) items[[length(items) + 1]] <- pu_tbl("covpar", "Covariance Parameter Estimates", list(pu_col("par", "Parameter", "text"), pu_col("est", "Estimate")), rows,
      sprintf("Repeated measures: %s within %s", repeated, cluster))
    return(list(title = "Linear Mixed Model", items = items, n = n))
  }

  rand <- sprintf("(1%s | %s)", if (length(slopes)) paste0(" + ", paste(unname(safe[slopes]), collapse = " + ")) else "", safe[[cluster]])
  if (has2) rand <- paste(rand, sprintf("(1 | %s)", safe[[cluster2]]), sep = " + ")
  fml <- stats::as.formula(sprintf("%s ~ %s + %s", safe[[dep]], rhs, rand))
  m <- lmerTest::lmer(fml, data = d_trt, REML = isTRUE(reml))
  ma <- if (length(factors)) lmerTest::lmer(fml, data = d_sum, REML = isTRUE(reml)) else m
  ll <- as.numeric(stats::logLik(m))
  vcall <- as.data.frame(lme4::VarCorr(m))
  pfix <- length(lme4::fixef(m))
  ic <- pu_spss_ic(ll, nrow(vcall), pfix, n, isTRUE(reml))
  items[[1]] <- info_tbl(c(list(
    list("Estimation", est),
    list("Number of observations", format(n)),
    list(sprintf("Number of groups (%s)", cluster), format(ngrp))),
    if (has2) list(list(sprintf("Number of groups (%s)", cluster2), format(nlevels(d[[safe[[cluster2]]]])))) else list(),
    list(list("-2 Log Likelihood", f3(-2 * ll)), list("AIC", f3(ic$aic)), list("BIC", f3(ic$bic)))))
  if (rhs != "1") {
    an <- as.data.frame(stats::anova(ma, type = 3, ddf = "Satterthwaite"))
    items[[length(items) + 1]] <- pu_tbl("anova", "Fixed Effects Omnibus Tests", list(
      pu_col("term", "", "text"), pu_col("F", "F"), pu_col("df1", "Num df", "integer"), pu_col("df2", "Den df"), pu_col("p", "p", "number", "zto,pvalue")),
      lapply(seq_len(nrow(an)), function(i) list(pu_term_label(rownames(an)[i], back), an[i, "F value"], an[i, "NumDF"], an[i, "DenDF"], an[i, "Pr(>F)"])),
      "Satterthwaite method for degrees of freedom")
  }
  co <- as.data.frame(stats::coef(summary(m)))
  items[[length(items) + 1]] <- fixed_tbl(lapply(seq_len(nrow(co)), function(i) list(term = rownames(co)[i], b = co[i, "Estimate"], se = co[i, "Std. Error"], df = co[i, "df"], t = co[i, "t value"], p = co[i, "Pr(>|t|)"])))
  vc <- vcall[is.na(vcall$var2), , drop = FALSE]
  rows <- lapply(seq_len(nrow(vc)), function(i) {
    isres <- vc$grp[i] == "Residual"
    list(if (isres) "Residual" else if (vc$grp[i] %in% names(back)) back[[vc$grp[i]]] else vc$grp[i], if (isres) "" else pu_term_label(vc$var1[i], back), vc$vcov[i], vc$sdcor[i])
  })
  notes <- character(0)
  if (isTRUE(icc) && !length(slopes)) {
    ve <- vc$vcov[vc$grp == "Residual"][1]; tot <- sum(vc$vcov)
    for (i in which(vc$grp != "Residual")) notes <- c(notes, sprintf("ICC (%s) = %.3f", back[[vc$grp[i]]], vc$vcov[i] / tot))
  }
  if (lme4::isSingular(m)) notes <- c(notes, "The model fit is singular: a random-effect variance is estimated as zero")
  items[[length(items) + 1]] <- pu_tbl("random", "Random Components", list(
    pu_col("grp", "Groups", "text"), pu_col("name", "Name", "text"), pu_col("var", "Variance"), pu_col("sd", "SD")), rows, notes)
  list(title = "Linear Mixed Model", items = items, n = n)
}
