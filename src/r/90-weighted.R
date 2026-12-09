# ============================================================================
# 小數加權：jmv 不支援加權，整數的加權值以重複資料列處理；加權值有小數時，下列常用分析改由
# 本系統直接以加權值計算（SPSS 的定義：個數為加權值的總和，變異數的分母為 Σw − 1）。
# 只列出主要的統計量；其餘分析仍把加權值四捨五入。
# ============================================================================

pu_wstats <- function(x, w) {
  ok <- !is.na(x) & !is.na(w) & w > 0
  x <- x[ok]; w <- w[ok]
  W <- sum(w)
  if (!length(x)) return(list(n = 0, mean = NA_real_, var = NA_real_, sd = NA_real_, se = NA_real_, min = NA_real_, max = NA_real_, sum = NA_real_))
  m <- sum(w * x) / W
  v <- if (W > 1) sum(w * (x - m)^2) / (W - 1) else NA_real_
  list(n = W, mean = m, var = v, sd = sqrt(v), se = sqrt(v / W), min = min(x), max = max(x), sum = sum(w * x))
}

pu_w_desc_table <- function(name, rows_spec, by = NULL) {
  cols <- c(list(pu_col("var", "", "text")), if (!is.null(by)) list(pu_col("g", by, "text")) else list(),
            list(pu_col("n", "N"), pu_col("mean", "Mean"), pu_col("se", "SE"), pu_col("sd", "SD"), pu_col("min", "Minimum"), pu_col("max", "Maximum")))
  t <- pu_tbl(name, "Descriptives", cols, lapply(rows_spec, function(r) c(list(r$var), if (!is.null(by)) list(r$g) else list(), list(r$s$n, r$s$mean, r$s$se, r$s$sd, r$s$min, r$s$max))),
              "N is the sum of the case weights")
  t$columns[[1]]$combineBelow <- TRUE
  t
}

pu_w_descriptives <- function(data, w, vars, splitBy = NULL, ...) {
  vars <- as.character(vars)
  by <- if (length(splitBy)) as.character(splitBy)[1] else NULL
  rows <- list()
  for (v in vars) {
    if (is.null(by)) rows[[length(rows) + 1]] <- list(var = v, s = pu_wstats(as.numeric(data[[v]]), w))
    else for (l in levels(droplevels(as.factor(data[[by]])))) {
      i <- !is.na(data[[by]]) & as.character(data[[by]]) == l
      rows[[length(rows) + 1]] <- list(var = v, g = l, s = pu_wstats(as.numeric(data[[v]])[i], w[i]))
    }
  }
  tb <- pu_w_desc_table("descriptives", rows, by)
  # 描述性統計另外列出變異數與總和
  extra <- pu_tbl("more", "Descriptives", c(list(pu_col("var", "", "text")), if (!is.null(by)) list(pu_col("g", by, "text")) else list(), list(pu_col("variance", "Variance"), pu_col("sum", "Sum"))),
                  lapply(rows, function(r) c(list(r$var), if (!is.null(by)) list(r$g) else list(), list(r$s$var, r$s$sum))))
  extra$columns[[1]]$combineBelow <- TRUE
  list(title = "Descriptives", items = list(tb, extra), n = sum(w))
}

pu_w_ttest_cols <- function() list(pu_col("var", "", "text"), pu_col("test", "", "text"), pu_col("t", "Statistic"), pu_col("df", "df"), pu_col("p", "p", "number", "zto,pvalue"),
                                   pu_col("md", "Mean difference"), pu_col("se", "SE difference"))

pu_w_ttestOneS <- function(data, w, vars, testValue = 0, ...) {
  vars <- as.character(vars)
  st <- lapply(vars, function(v) pu_wstats(as.numeric(data[[v]]), w))
  rows <- lapply(seq_along(vars), function(i) {
    s <- st[[i]]; t <- (s$mean - testValue) / s$se; df <- s$n - 1
    list(vars[i], "Student's t", t, df, 2 * stats::pt(-abs(t), df), s$mean - testValue, s$se)
  })
  list(title = "One Sample T-Test", items = list(
    pu_tbl("ttest", "One Sample T-Test", pu_w_ttest_cols(), rows, sprintf("Hₐ μ ≠ %s", format(testValue))),
    pu_w_desc_table("desc", lapply(seq_along(vars), function(i) list(var = vars[i], s = st[[i]])))), n = sum(w))
}

pu_w_ttestIS <- function(data, w, vars, group, ...) {
  vars <- as.character(vars)
  g <- droplevels(as.factor(data[[group]]))
  lv <- levels(g)
  if (length(lv) != 2) stop(sprintf("Grouping variable '%s' must have exactly 2 levels", group), call. = FALSE)
  rows <- list(); drows <- list()
  for (v in vars) {
    x <- as.numeric(data[[v]])
    a <- pu_wstats(x[!is.na(g) & g == lv[1]], w[!is.na(g) & g == lv[1]])
    b <- pu_wstats(x[!is.na(g) & g == lv[2]], w[!is.na(g) & g == lv[2]])
    md <- a$mean - b$mean
    df1 <- a$n + b$n - 2
    se1 <- sqrt(((a$n - 1) * a$var + (b$n - 1) * b$var) / df1 * (1 / a$n + 1 / b$n))
    se2 <- sqrt(a$var / a$n + b$var / b$n)
    df2 <- se2^4 / ((a$var / a$n)^2 / (a$n - 1) + (b$var / b$n)^2 / (b$n - 1))
    rows[[length(rows) + 1]] <- list(v, "Student's t", md / se1, df1, 2 * stats::pt(-abs(md / se1), df1), md, se1)
    rows[[length(rows) + 1]] <- list(v, "Welch's t", md / se2, df2, 2 * stats::pt(-abs(md / se2), df2), md, se2)
    drows[[length(drows) + 1]] <- list(var = v, g = lv[1], s = a)
    drows[[length(drows) + 1]] <- list(var = v, g = lv[2], s = b)
  }
  t <- pu_tbl("ttest", "Independent Samples T-Test", pu_w_ttest_cols(), rows)
  t$columns[[1]]$combineBelow <- TRUE
  list(title = "Independent Samples T-Test", items = list(t, pu_w_desc_table("desc", drows, group)), n = sum(w))
}

pu_w_ttestPS <- function(data, w, pairs, ...) {
  rows <- list(); drows <- list()
  for (pr in pairs) {
    if (is.null(pr$i1) || is.null(pr$i2)) next
    x <- as.numeric(data[[pr$i1]]); y <- as.numeric(data[[pr$i2]])
    ok <- !is.na(x) & !is.na(y)
    s <- pu_wstats((x - y)[ok], w[ok])
    t <- s$mean / s$se; df <- s$n - 1
    lab <- sprintf("%s – %s", pr$i1, pr$i2)
    rows[[length(rows) + 1]] <- list(lab, "Student's t", t, df, 2 * stats::pt(-abs(t), df), s$mean, s$se)
    drows[[length(drows) + 1]] <- list(var = pr$i1, s = pu_wstats(x[ok], w[ok]))
    drows[[length(drows) + 1]] <- list(var = pr$i2, s = pu_wstats(y[ok], w[ok]))
  }
  if (!length(rows)) stop("No observations remain", call. = FALSE)
  list(title = "Paired Samples T-Test", items = list(pu_tbl("ttest", "Paired Samples T-Test", pu_w_ttest_cols(), rows), pu_w_desc_table("desc", drows)), n = sum(w))
}

pu_w_anovaOneW <- function(data, w, deps, group, ...) {
  deps <- as.character(deps)
  g <- droplevels(as.factor(data[[group]]))
  rows <- list(); drows <- list()
  for (v in deps) {
    x <- as.numeric(data[[v]])
    ok <- !is.na(x) & !is.na(g)
    gg <- droplevels(g[ok]); lv <- levels(gg); k <- length(lv)
    if (k < 2) stop("must have 2 or more levels", call. = FALSE)
    st <- lapply(lv, function(l) pu_wstats(x[ok][gg == l], w[ok][gg == l]))
    W <- vapply(st, function(s) s$n, 0); m <- vapply(st, function(s) s$mean, 0); vv <- vapply(st, function(s) s$var, 0)
    gm <- sum(W * m) / sum(W)
    ssb <- sum(W * (m - gm)^2); ssw <- sum((W - 1) * vv)
    df1 <- k - 1; df2 <- sum(W) - k
    f <- (ssb / df1) / (ssw / df2)
    ww <- W / vv; mw <- sum(ww * m) / sum(ww)
    lam <- sum((1 - ww / sum(ww))^2 / (W - 1))
    fw <- (sum(ww * (m - mw)^2) / (k - 1)) / (1 + 2 * (k - 2) / (k^2 - 1) * lam)
    dfw <- (k^2 - 1) / (3 * lam)
    rows[[length(rows) + 1]] <- list(v, "Welch's", fw, df1, dfw, stats::pf(fw, df1, dfw, lower.tail = FALSE))
    rows[[length(rows) + 1]] <- list(v, "Fisher's", f, df1, df2, stats::pf(f, df1, df2, lower.tail = FALSE))
    for (i in seq_len(k)) drows[[length(drows) + 1]] <- list(var = v, g = lv[i], s = st[[i]])
  }
  t <- pu_tbl("anova", "One-Way ANOVA", list(pu_col("var", "", "text"), pu_col("test", "", "text"), pu_col("F", "F"), pu_col("df1", "df1", "integer"), pu_col("df2", "df2"), pu_col("p", "p", "number", "zto,pvalue")), rows)
  t$columns[[1]]$combineBelow <- TRUE
  list(title = "One-Way ANOVA", items = list(t, pu_w_desc_table("desc", drows, group)), n = sum(w))
}

pu_w_corrMatrix <- function(data, w, vars, ...) {
  vars <- as.character(vars)
  if (length(vars) < 2) stop("requires at least 2 variables", call. = FALSE)
  pr <- utils::combn(length(vars), 2)
  rows <- lapply(seq_len(ncol(pr)), function(j) {
    x <- as.numeric(data[[vars[pr[1, j]]]]); y <- as.numeric(data[[vars[pr[2, j]]]])
    ok <- !is.na(x) & !is.na(y)
    W <- sum(w[ok])
    r <- stats::cov.wt(cbind(x[ok], y[ok]), wt = w[ok], cor = TRUE)$cor[1, 2]
    df <- W - 2
    t <- r * sqrt(df / (1 - r^2))
    list(vars[pr[1, j]], vars[pr[2, j]], r, df, 2 * stats::pt(-abs(t), df), W)
  })
  list(title = "Correlation Matrix", items = list(pu_tbl("matrix", "Correlation Matrix", list(
    pu_col("v1", "", "text"), pu_col("v2", "", "text"), pu_col("r", "Pearson's r"), pu_col("df", "df"), pu_col("p", "p", "number", "zto,pvalue"), pu_col("n", "N")), rows,
    "N is the sum of the case weights")), n = sum(w))
}

pu_w_linReg <- function(data, w, dep, covs = character(0), factors = character(0), ...) {
  covs <- as.character(covs); factors <- as.character(factors)
  preds <- c(covs, factors)
  if (!length(preds)) stop("requires at least 1 predictor", call. = FALSE)
  used <- c(dep, preds)
  ok <- stats::complete.cases(data[, used, drop = FALSE])
  d <- data[ok, used, drop = FALSE]; ww <- w[ok]
  safe <- stats::setNames(paste0("v", seq_along(used)), used)
  back <- stats::setNames(names(safe), unname(safe))
  names(d) <- unname(safe[names(d)])
  levs <- list()
  for (f in factors) { a <- pu_code_factor(d[[safe[[f]]]], "first", FALSE); d[[safe[[f]]]] <- a$f; levs[[safe[[f]]]] <- a$levels }
  d$.w <- ww
  m <- stats::lm(stats::as.formula(sprintf("%s ~ %s", safe[[dep]], paste(unname(safe[preds]), collapse = " + "))), data = d, weights = .w)
  b <- stats::coef(m)
  if (anyNA(b)) stop("computationally singular", call. = FALSE)
  W <- sum(ww); p <- length(b); dfr <- W - p
  y <- d[[safe[[dep]]]]
  rss <- sum(ww * stats::residuals(m)^2); tss <- sum(ww * (y - sum(ww * y) / W)^2)
  # lm 以列數計算自由度；改用加權後的個數（SPSS 的定義）
  se <- sqrt(diag(stats::vcov(m)) * m$df.residual / dfr)
  t <- b / se
  r2 <- 1 - rss / tss
  f <- ((tss - rss) / (p - 1)) / (rss / dfr)
  fit <- pu_tbl("modelFit", "Model Fit Measures", list(pu_col("r", "R"), pu_col("r2", "R²"), pu_col("r2adj", "Adjusted R²"), pu_col("F", "F"), pu_col("df1", "df1", "integer"), pu_col("df2", "df2"), pu_col("p", "p", "number", "zto,pvalue")),
    list(list(sqrt(max(r2, 0)), r2, 1 - (1 - r2) * (W - 1) / dfr, f, p - 1, dfr, stats::pf(f, p - 1, dfr, lower.tail = FALSE))))
  co <- pu_tbl("coef", sprintf("Model Coefficients - %s", dep), list(pu_col("term", "Predictor", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"), pu_col("t", "t"), pu_col("p", "p", "number", "zto,pvalue")),
    lapply(seq_along(b), function(i) list(pu_coef_label(names(b)[i], back, levs), unname(b[i]), unname(se[i]), unname(t[i]), 2 * stats::pt(-abs(unname(t[i])), dfr))))
  list(title = "Linear Regression", items = list(fit, co), n = sum(w))
}

PU_WEIGHTED <- list(descriptives = pu_w_descriptives, ttestOneS = pu_w_ttestOneS, ttestIS = pu_w_ttestIS, ttestPS = pu_w_ttestPS,
                    anovaOneW = pu_w_anovaOneW, corrMatrix = pu_w_corrMatrix, linReg = pu_w_linReg)

# 目前的加權變數（套用篩選後）是否含有非整數的值
pu_weight_fractional <- function() {
  if (is.null(.pu$weight)) return(FALSE)
  w <- pu_column(.pu$weight, "numeric")[pu_filter_rows()]
  any(!is.na(w) & w > 0 & abs(w - floor(w + 0.5)) > 1e-8)
}
