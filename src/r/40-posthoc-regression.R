# ============================================================================
# 以下為 jmv 沒有的分析，以 R 內建函數與套件庫已有的套件（MASS、lme4／lmerTest、survival）計算，
# 回傳與 jmv 相同結構的表格與圖。
# ============================================================================

pu_plot <- function(name, title, w, h, draw) {
  s <- svglite::svgstring(width = w / 72, height = h / 72, standalone = TRUE)
  ok <- tryCatch({ draw(); TRUE }, error = function(e) FALSE)
  grDevices::dev.off()
  if (!ok) return(NULL)
  list(type = "image", name = name, title = title, svg = as.character(s()), width = w, height = h)
}

pu_ci_cols <- function(ciWidth) {
  st <- sprintf("%s%% Confidence Interval", format(ciWidth))
  list(pu_col("lower", "Lower", superTitle = st), pu_col("upper", "Upper", superTitle = st))
}

# ---- 事後比較：LSD、Bonferroni、Sidak、Scheffé（以單因子變異數分析的合併誤差項計算） ----

# SNK 與 Duncan：同質子集（與 SPSS 相同，以各組人數的調和平均數計算）
pu_range_subsets <- function(method, dep, lv, m, ng, mse, dfe, alpha) {
  k <- length(m); o <- order(m); ms <- m[o]
  nh <- k / sum(1 / ng); se <- sqrt(mse / nh)
  sig <- function(i, j) {
    p <- j - i + 1
    if (p < 2) return(1)
    pr <- stats::ptukey((ms[j] - ms[i]) / se, p, dfe)
    if (method == "duncan") 1 - pr^(1 / (p - 1)) else 1 - pr
  }
  # hom[i, j]：排序後第 i 到第 j 組的平均數沒有顯著差異（或被更大的同質範圍包含）
  hom <- matrix(FALSE, k, k)
  for (p in k:1) for (i in seq_len(k - p + 1)) {
    j <- i + p - 1
    hom[i, j] <- (p == 1) || sig(i, j) >= alpha || (i > 1 && hom[i - 1, j]) || (j < k && hom[i, j + 1])
  }
  sets <- list()
  for (i in seq_len(k)) for (j in i:k) if (hom[i, j] && !(i > 1 && hom[i - 1, j]) && !(j < k && hom[i, j + 1])) sets[[length(sets) + 1]] <- c(i, j)
  ns <- length(sets)
  rows <- lapply(seq_len(k), function(r) c(list(lv[o[r]], as.integer(ng[o[r]])), lapply(sets, function(s) if (r >= s[1] && r <= s[2]) ms[r] else NA_real_)))
  rows[[k + 1]] <- c(list("Sig.", NA_integer_), lapply(sets, function(s) sig(s[1], s[2])))
  notes <- c("Means for groups in homogeneous subsets are displayed", sprintf("Uses Harmonic Mean Sample Size = %.3f", nh))
  if (length(unique(ng)) > 1) notes <- c(notes, "The group sizes are unequal. The harmonic mean of the group sizes is used. Type I error levels are not guaranteed")
  pu_tbl(paste0("ph_", method, "_", dep), sprintf("%s Homogeneous Subsets – %s", if (method == "snk") "Student-Newman-Keuls" else "Duncan", dep),
    c(list(pu_col("g", "Group", "text"), pu_col("n", "N", "integer")),
      lapply(seq_len(ns), function(s) pu_col(paste0("s", s), as.character(s), superTitle = sprintf("Subset for alpha = %s", format(alpha))))),
    rows, notes)
}

# Dunnett：各組與控制組比較（雙尾）；p 值與臨界值取自多變量 t 分配
pu_dunnett <- function(dep, lv, m, ng, mse, dfe, alpha, ciWidth, ref) {
  k <- length(m)
  ctrl <- if (identical(ref, "first")) 1L else k
  oth <- setdiff(seq_len(k), ctrl)
  lam <- sqrt(ng[oth] / (ng[oth] + ng[ctrl]))
  R <- outer(lam, lam); diag(R) <- 1
  old <- if (exists(".Random.seed", envir = globalenv())) get(".Random.seed", envir = globalenv()) else NULL
  on.exit(if (is.null(old)) suppressWarnings(rm(".Random.seed", envir = globalenv())) else assign(".Random.seed", old, envir = globalenv()))
  set.seed(20240101)
  nc <- length(oth)
  alg <- mvtnorm::GenzBretz(maxpts = 100000, abseps = 1e-5)
  crit <- if (nc == 1) stats::qt(1 - alpha / 2, dfe) else as.numeric(mvtnorm::qmvt(1 - alpha, tail = "both.tails", df = dfe, corr = R, algorithm = alg)$quantile)
  rows <- lapply(seq_len(nc), function(j) {
    a <- oth[j]
    diff <- m[a] - m[ctrl]; se <- sqrt(mse * (1 / ng[a] + 1 / ng[ctrl])); t <- diff / se
    p <- if (nc == 1) 2 * stats::pt(-abs(t), dfe) else 1 - as.numeric(mvtnorm::pmvt(lower = rep(-abs(t), nc), upper = rep(abs(t), nc), df = dfe, corr = R, algorithm = alg))
    list(lv[a], lv[ctrl], diff, se, t, dfe, max(0, min(1, p)), diff - crit * se, diff + crit * se)
  })
  pu_tbl(paste0("ph_dunnett_", dep), sprintf("Dunnett Post-Hoc Test – %s", dep),
    c(list(pu_col("g1", "Group 1", "text"), pu_col("g2", "Group 2", "text"), pu_col("md", "Mean difference"), pu_col("se", "SE"),
           pu_col("t", "t"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")), pu_ci_cols(ciWidth)),
    rows, sprintf("Dunnett t-tests (2-sided) treat one group as a control (%s) and compare all other groups against it", lv[ctrl]))
}

pu_an_posthoc <- function(data, deps, group, methods, ciWidth = 95, dunnettRef = "last") {
  items <- list()
  labels <- c(lsd = "LSD", bonferroni = "Bonferroni", sidak = "Sidak", scheffe = "Scheffe")
  alpha <- 1 - ciWidth / 100
  for (dep in as.character(deps)) {
    ok <- !is.na(data[[dep]]) & !is.na(data[[group]])
    y <- data[[dep]][ok]; g <- droplevels(data[[group]][ok])
    lv <- levels(g); k <- length(lv); n <- length(y)
    if (k < 2 || n - k < 1) next
    m <- as.numeric(tapply(y, g, mean)); ng <- as.numeric(table(g))
    dfe <- n - k
    mse <- sum((y - m[as.integer(g)])^2) / dfe
    pairs <- utils::combn(k, 2)
    np <- ncol(pairs)
    for (method in as.character(methods)) {
      if (method %in% c("snk", "duncan")) { items[[length(items) + 1]] <- pu_range_subsets(method, dep, lv, m, ng, mse, dfe, alpha); next }
      if (method == "dunnett") { items[[length(items) + 1]] <- pu_dunnett(dep, lv, m, ng, mse, dfe, alpha, ciWidth, dunnettRef); next }
      rows <- lapply(seq_len(np), function(j) {
        a <- pairs[1, j]; b <- pairs[2, j]
        diff <- m[a] - m[b]; se <- sqrt(mse * (1 / ng[a] + 1 / ng[b])); t <- diff / se
        p0 <- 2 * stats::pt(-abs(t), dfe)
        if (method == "bonferroni") { p <- min(1, p0 * np); crit <- stats::qt(1 - alpha / (2 * np), dfe) }
        else if (method == "sidak") { p <- 1 - (1 - p0)^np; crit <- stats::qt(1 - (1 - (1 - alpha)^(1 / np)) / 2, dfe) }
        else if (method == "scheffe") { p <- stats::pf(t^2 / (k - 1), k - 1, dfe, lower.tail = FALSE); crit <- sqrt((k - 1) * stats::qf(1 - alpha, k - 1, dfe)) }
        else { p <- p0; crit <- stats::qt(1 - alpha / 2, dfe) }
        list(lv[a], lv[b], diff, se, t, dfe, p, diff - crit * se, diff + crit * se)
      })
      items[[length(items) + 1]] <- pu_tbl(
        paste0("ph_", method, "_", dep), sprintf("%s Post-Hoc Test – %s", labels[[method]], dep),
        c(list(pu_col("g1", "Group 1", "text"), pu_col("g2", "Group 2", "text"), pu_col("md", "Mean difference"), pu_col("se", "SE"),
               pu_col("t", "t"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")), pu_ci_cols(ciWidth)),
        rows,
        if (method == "lsd") "LSD does not adjust for multiple comparisons" else character(0))
    }
  }
  list(title = "Post Hoc Tests", items = items)
}

# ---- 逐步迴歸（SPSS REGRESSION 的 STEPWISE／FORWARD／BACKWARD：以 F 的機率決定進入與移除） ----

# forced：第一個區塊，以「輸入法」強迫進入，之後不會被移除；covs、factors：第二個區塊，逐步選取的候選變數。
# 類別變數以第一個類別為參照組編成虛擬變數，每個虛擬變數各自進出模型。
pu_an_stepreg <- function(data, dep, covs = character(0), factors = character(0), forced = character(0), method = "stepwise", pin = 0.05, pout = 0.10, excluded = TRUE, ci = FALSE, ciWidth = 95, collin = FALSE) {
  forced <- as.character(forced); factors <- as.character(factors)
  covs <- setdiff(as.character(covs), forced)
  d <- data[, c(dep, forced, covs, factors), drop = FALSE]
  d <- d[stats::complete.cases(d), , drop = FALSE]
  n <- nrow(d)
  if (n < 3) stop("too few observations", call. = FALSE)
  if (pin > pout) stop("PU_STEPPIN", call. = FALSE)
  xc <- list()
  for (v in c(forced, covs)) xc[[v]] <- as.numeric(d[[v]])
  for (f in factors) {
    fx <- droplevels(d[[f]]); lv <- levels(fx)
    if (length(lv) < 2) stop("must have 2 or more levels", call. = FALSE)
    for (l in lv[-1]) xc[[sprintf("%s: %s – %s", f, l, lv[1])]] <- as.numeric(fx == l)
  }
  X <- do.call(cbind, xc); storage.mode(X) <- "double"
  covs <- names(xc); colnames(X) <- NULL
  p <- length(covs); pf <- length(forced)
  y <- as.numeric(d[[dep]])
  sdx <- apply(X, 2, stats::sd); sdy <- stats::sd(y)
  if (!is.finite(sdy) || sdy == 0) stop("variance is zero", call. = FALSE)
  tss <- sum((y - mean(y))^2)
  fit <- function(S) {
    Xs <- cbind(1, X[, S, drop = FALSE]); q <- qr(Xs)
    dfr <- n - ncol(Xs)
    if (q$rank < ncol(Xs) || dfr < 1) return(NULL)
    b <- qr.coef(q, y); rss <- sum((y - Xs %*% b)^2)
    se <- sqrt(diag(chol2inv(qr.R(q))) * rss / dfr)
    t <- as.numeric(b) / se
    list(S = S, b = as.numeric(b), se = se, t = t, p = 2 * stats::pt(-abs(t), dfr), rss = rss, dfr = dfr, r2 = 1 - rss / tss)
  }
  tolerance <- function(j, S) {
    if (!length(S)) return(1)
    r <- qr.resid(qr(cbind(1, X[, S, drop = FALSE])), X[, j])
    sum(r^2) / sum((X[, j] - mean(X[, j]))^2)
  }
  enter_stats <- function(j, S) {
    tl <- tolerance(j, S)
    if (!is.finite(tl) || tl < 1e-4) return(NULL)
    f <- fit(c(S, j))
    if (is.null(f)) return(NULL)
    i <- length(f$b)
    list(t = f$t[i], p = f$p[i], beta = f$b[i] * sdx[[j]] / sdy, partial = f$t[i] / sqrt(f$t[i]^2 + f$dfr), tol = tl)
  }
  S <- seq_len(pf); models <- list()
  add_model <- function(S, entered, removed) models[[length(models) + 1]] <<- list(f = fit(S), entered = entered, removed = removed)
  if (pf > 0 && is.null(fit(S))) stop("computationally singular", call. = FALSE)
  if (pf > 0 && method != "backward") add_model(S, covs[S], character(0))
  if (method == "backward") {
    S <- seq_len(p)
    if (is.null(fit(S))) stop("computationally singular", call. = FALSE)
    add_model(S, covs, character(0))
  }
  for (iter in seq_len(4 * p + 10)) {
    changed <- FALSE
    if (method != "backward") {
      cand <- setdiff(seq_len(p), S)
      if (length(cand)) {
        ps <- vapply(cand, function(j) { e <- enter_stats(j, S); if (is.null(e)) Inf else e$p }, 0)
        j <- which.min(ps)
        if (length(j) && ps[j] <= pin) { S <- c(S, cand[j]); add_model(S, covs[cand[j]], character(0)); changed <- TRUE }
      }
    }
    if ((method == "stepwise" && changed) || method == "backward") {
      repeat {
        if (length(S) <= pf) break
        ps <- fit(S)$p[-1]; ps[S <= pf] <- -Inf; j <- which.max(ps)
        if (ps[j] < pout) break
        rem <- S[j]; S <- S[-j]
        add_model(S, character(0), covs[rem]); changed <- TRUE
      }
    }
    if (!changed) break
  }
  if (length(models) <= as.integer(pf > 0 && method != "backward")) { if (!length(models)) stop("PU_STEPNONE", call. = FALSE) }
  nm <- length(models)
  mlab <- as.character(seq_len(nm))
  mname <- c(stepwise = "Stepwise", forward = "Forward", backward = "Backward")[[method]]
  crit <- sprintf("Method: %s. Probability of F to enter <= %s, probability of F to remove >= %s", mname, format(pin), format(pout))
  if (method == "forward") crit <- sprintf("Method: Forward. Probability of F to enter <= %s", format(pin))
  if (method == "backward") crit <- sprintf("Method: Backward. Probability of F to remove >= %s", format(pout))
  items <- list()
  items[[1]] <- pu_tbl("entered", "Variables Entered/Removed",
    list(pu_col("model", "Model", "text"), pu_col("entered", "Variables Entered", "text"), pu_col("removed", "Variables Removed", "text")),
    lapply(seq_len(nm), function(i) list(mlab[i], paste(models[[i]]$entered, collapse = ", "), paste(models[[i]]$removed, collapse = ", "))),
    c(sprintf("Dependent variable: %s", dep), crit,
      if (pf > 0) sprintf("Block 1 (method: Enter): %s. These variables stay in every model", paste(forced, collapse = ", ")) else character(0)))
  # 模型摘要
  rows <- list()
  for (i in seq_len(nm)) {
    f <- models[[i]]$f; k <- length(f$S)
    prev_r2 <- if (i == 1) 0 else models[[i - 1]]$f$r2
    prev_k <- if (i == 1) 0 else length(models[[i - 1]]$f$S)
    big <- if (k >= prev_k) f else models[[i - 1]]$f
    df1 <- abs(k - prev_k)
    fch <- if (df1 > 0) (abs(f$r2 - prev_r2) / df1) / ((1 - big$r2) / big$dfr) else NA_real_
    rows[[i]] <- list(mlab[i], sqrt(max(f$r2, 0)), f$r2, 1 - (1 - f$r2) * (n - 1) / f$dfr, sqrt(f$rss / f$dfr), f$r2 - prev_r2, fch, df1, big$dfr,
                      if (is.na(fch)) NA_real_ else stats::pf(fch, df1, big$dfr, lower.tail = FALSE))
  }
  items[[2]] <- pu_tbl("summary", "Model Summary", list(
    pu_col("model", "Model", "text"), pu_col("r", "R"), pu_col("r2", "R²"), pu_col("r2adj", "Adjusted R²"), pu_col("see", "Std. Error of the Estimate"),
    pu_col("r2ch", "R² Change", superTitle = "Change Statistics"), pu_col("fch", "F Change", superTitle = "Change Statistics"),
    pu_col("df1", "df1", "integer", superTitle = "Change Statistics"), pu_col("df2", "df2", "integer", superTitle = "Change Statistics"),
    pu_col("pch", "p", "number", "zto,pvalue", superTitle = "Change Statistics")), rows)
  # ANOVA
  rows <- list()
  for (i in seq_len(nm)) {
    f <- models[[i]]$f; k <- length(f$S); ssr <- tss - f$rss
    fv <- if (k > 0) (ssr / k) / (f$rss / f$dfr) else NA_real_
    rows[[length(rows) + 1]] <- list(mlab[i], "Regression", ssr, k, if (k > 0) ssr / k else NA_real_, fv, if (k > 0) stats::pf(fv, k, f$dfr, lower.tail = FALSE) else NA_real_)
    rows[[length(rows) + 1]] <- list(mlab[i], "Residual", f$rss, f$dfr, f$rss / f$dfr, NA_real_, NA_real_)
    rows[[length(rows) + 1]] <- list(mlab[i], "Total", tss, n - 1, NA_real_, NA_real_, NA_real_)
  }
  t2 <- pu_tbl("anova", "ANOVA", list(
    pu_col("model", "Model", "text"), pu_col("src", "", "text"), pu_col("ss", "Sum of Squares"), pu_col("df", "df", "integer"),
    pu_col("ms", "Mean Square"), pu_col("F", "F"), pu_col("p", "p", "number", "zto,pvalue")), rows)
  t2$columns[[1]]$combineBelow <- TRUE
  items[[3]] <- t2
  # 係數
  alpha <- 1 - ciWidth / 100
  rows <- list()
  for (i in seq_len(nm)) {
    f <- models[[i]]$f
    terms <- c("Intercept", covs[f$S])
    for (r in seq_along(terms)) {
      j <- if (r == 1) NA else f$S[r - 1]
      row <- list(mlab[i], terms[r], f$b[r], f$se[r], if (r == 1) NA_real_ else f$b[r] * sdx[[j]] / sdy, f$t[r], f$p[r])
      if (isTRUE(ci)) { h <- stats::qt(1 - alpha / 2, f$dfr) * f$se[r]; row <- c(row, list(f$b[r] - h, f$b[r] + h)) }
      if (isTRUE(collin)) { tl <- if (r == 1) NA_real_ else tolerance(j, setdiff(f$S, j)); row <- c(row, list(tl, if (is.na(tl)) NA_real_ else 1 / tl)) }
      rows[[length(rows) + 1]] <- row
    }
  }
  cols <- list(pu_col("model", "Model", "text"), pu_col("term", "Predictor", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"),
               pu_col("beta", "Stand. Estimate"), pu_col("t", "t"), pu_col("p", "p", "number", "zto,pvalue"))
  if (isTRUE(ci)) cols <- c(cols, pu_ci_cols(ciWidth))
  if (isTRUE(collin)) cols <- c(cols, list(pu_col("tol", "Tolerance", superTitle = "Collinearity Statistics"), pu_col("vif", "VIF", superTitle = "Collinearity Statistics")))
  t3 <- pu_tbl("coef", "Model Coefficients", cols, rows)
  t3$columns[[1]]$combineBelow <- TRUE
  items[[4]] <- t3
  if (isTRUE(excluded)) {
    rows <- list()
    for (i in seq_len(nm)) {
      S <- models[[i]]$f$S
      for (j in setdiff(seq_len(p), S)) {
        e <- enter_stats(j, S)
        rows[[length(rows) + 1]] <- if (is.null(e)) list(mlab[i], covs[j], NA_real_, NA_real_, NA_real_, NA_real_, tolerance(j, S))
                                    else list(mlab[i], covs[j], e$beta, e$t, e$p, e$partial, e$tol)
      }
    }
    if (length(rows)) {
      t4 <- pu_tbl("excluded", "Excluded Variables", list(
        pu_col("model", "Model", "text"), pu_col("term", "Predictor", "text"), pu_col("beta", "Beta In"), pu_col("t", "t"),
        pu_col("p", "p", "number", "zto,pvalue"), pu_col("partial", "Partial Correlation"), pu_col("tol", "Tolerance")), rows)
      t4$columns[[1]]$combineBelow <- TRUE
      items[[5]] <- t4
    }
  }
  list(title = "Stepwise Linear Regression", items = items, n = n)
}
