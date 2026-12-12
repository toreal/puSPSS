# ---- 存活分析：Kaplan-Meier 與 Cox 迴歸（survival 套件） ----

pu_surv_data <- function(data, time, status, event, extra = character(0)) {
  used <- unique(c(time, status, extra))
  ok <- stats::complete.cases(data[, used, drop = FALSE])
  d <- data[ok, used, drop = FALSE]
  t <- as.numeric(d[[time]])
  if (any(t < 0)) stop("PU_SURVNEG", call. = FALSE)
  st <- d[[status]]
  ev <- if (is.factor(st)) as.character(st) == as.character(event) else as.numeric(st) == suppressWarnings(as.numeric(event))
  ev[is.na(ev)] <- FALSE
  if (!any(ev)) stop("PU_SURVNOEVENT", call. = FALSE)
  list(d = d, t = t, ev = ev, ok = ok)
}

# 加權對數等級檢定：weight = 1（Log Rank）、n（Breslow）、sqrt(n)（Tarone-Ware）。
# strata：分層因子；各層的 U 與 V 相加（合併各層的檢定）
pu_logrank <- function(t, ev, g, kind, strata = NULL) {
  g <- droplevels(g)
  k <- nlevels(g); gi <- as.integer(g)
  U <- numeric(k); V <- matrix(0, k, k)
  sl <- if (is.null(strata)) list(seq_along(t)) else split(seq_along(t), droplevels(strata))
  for (idx in sl) {
    ts <- t[idx]; es <- ev[idx]; gs <- gi[idx]
    for (tt in sort(unique(ts[es]))) {
      risk <- ts >= tt
      nj <- tabulate(gs[risk], k); nt <- sum(nj)
      dj <- tabulate(gs[es & ts == tt], k); dt <- sum(dj)
      w <- switch(kind, breslow = nt, tarone = sqrt(nt), 1)
      U <- U + w * (dj - nj * dt / nt)
      if (nt > 1) V <- V + w^2 * dt * (nt - dt) / (nt - 1) * (diag(nj / nt, k) - outer(nj, nj) / nt^2)
    }
  }
  i <- seq_len(k - 1)
  chi <- tryCatch(as.numeric(t(U[i]) %*% solve(V[i, i, drop = FALSE], U[i])), error = function(e) NA_real_)
  list(chi = chi, df = k - 1, p = stats::pchisq(chi, k - 1, lower.tail = FALSE))
}

# 中位數與標準誤（SPSS 的定義）：中位數是累積存活機率第一次降到 0.5 以下（含）的時間；
# 標準誤 = se(S(t)) / f(t)，f(t) 以 S 在 0.55 與 0.45 附近兩點之間的斜率估計
pu_km_median <- function(fit) {
  tt <- fit$time; S <- fit$surv
  seS <- fit$std.err * S
  i <- which(S <= 0.5)[1]
  if (is.na(i)) return(c(NA_real_, NA_real_))
  med <- tt[i]
  iu <- which(S >= 0.55); il <- which(S <= 0.45)
  tu <- if (length(iu)) tt[max(iu)] else 0
  Su <- if (length(iu)) S[max(iu)] else 1
  tl <- if (length(il)) tt[min(il)] else tt[length(tt)]
  Sl <- if (length(il)) S[min(il)] else S[length(S)]
  f <- if (tl > tu) (Su - Sl) / (tl - tu) else NA_real_
  se <- if (is.finite(f) && f > 0 && is.finite(seS[i])) seS[i] / f else NA_real_
  c(med, se)
}

pu_an_km <- function(data, time, status, event = 1, group = NULL, strata = NULL, tests = c("logrank"), pairwise = FALSE, table = FALSE, plot = TRUE, ciPlot = FALSE, censorMarks = TRUE) {
  has_g <- !is.null(group) && length(group) == 1 && nzchar(group)
  has_s <- has_g && !is.null(strata) && length(strata) == 1 && nzchar(strata) && !identical(strata, group)
  sd <- pu_surv_data(data, time, status, event, c(if (has_g) group, if (has_s) strata))
  t <- sd$t; ev <- sd$ev
  g <- if (has_g) droplevels(sd$d[[group]]) else factor(rep("Overall", length(t)))
  st <- if (has_s) droplevels(sd$d[[strata]]) else NULL
  lv <- levels(g); k <- length(lv); n <- length(t)
  S <- survival::Surv(t, ev)
  fits <- lapply(lv, function(l) survival::survfit(S[g == l] ~ 1, conf.type = "log"))
  all_fit <- survival::survfit(S ~ 1, conf.type = "log")
  items <- list()
  # 觀察值處理摘要
  cs <- function(lab, idx) list(lab, sum(idx), sum(ev[idx]), sum(!ev[idx]), sum(!ev[idx]) / sum(idx))
  rows <- lapply(seq_len(k), function(i) cs(lv[i], g == lv[i]))
  if (k > 1) rows[[k + 1]] <- cs("Overall", rep(TRUE, n))
  items[[1]] <- pu_tbl("cases", "Case Processing Summary", list(
    pu_col("group", if (has_g) group else "", "text"), pu_col("n", "Total N", "integer"), pu_col("events", "N of Events", "integer"),
    pu_col("cens", "N", "integer", superTitle = "Censored"), pu_col("censpc", "Percent", "number", "pc", superTitle = "Censored")), rows)
  # 存活時間的平均數與中位數
  z <- stats::qnorm(0.975)
  ms <- function(lab, fit) {
    tb <- summary(fit, rmean = "individual")$table
    md <- pu_km_median(fit)
    list(lab, tb[["rmean"]], tb[["se(rmean)"]], tb[["rmean"]] - z * tb[["se(rmean)"]], tb[["rmean"]] + z * tb[["se(rmean)"]],
         md[1], md[2], md[1] - z * md[2], md[1] + z * md[2])
  }
  rows <- lapply(seq_len(k), function(i) ms(lv[i], fits[[i]]))
  if (k > 1) rows[[k + 1]] <- ms("Overall", all_fit)
  items[[2]] <- pu_tbl("means", "Means and Medians for Survival Time", list(
    pu_col("group", if (has_g) group else "", "text"),
    pu_col("mean", "Estimate", superTitle = "Mean"), pu_col("mse", "SE", superTitle = "Mean"), pu_col("mlo", "Lower", superTitle = "Mean"), pu_col("mhi", "Upper", superTitle = "Mean"),
    pu_col("med", "Estimate", superTitle = "Median"), pu_col("medse", "SE", superTitle = "Median"), pu_col("medlo", "Lower", superTitle = "Median"), pu_col("medhi", "Upper", superTitle = "Median")), rows,
    c("Lower and Upper are 95% confidence limits", "Estimation of the mean is limited to the largest survival time if it is censored"))
  labs <- c(logrank = "Log Rank (Mantel-Cox)", breslow = "Breslow (Generalized Wilcoxon)", tarone = "Tarone-Ware")
  kinds <- intersect(names(labs), as.character(tests))
  if (k > 1 && length(kinds)) {
    rows <- lapply(kinds, function(kind) { r <- pu_logrank(t, ev, g, kind, st); list(labs[[kind]], r$chi, r$df, r$p) })
    items[[length(items) + 1]] <- pu_tbl("tests", "Overall Comparisons", list(
      pu_col("test", "", "text"), pu_col("chi", "χ²"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")), rows,
      c(sprintf("Test of equality of survival distributions for the different levels of %s", group),
        if (has_s) sprintf("Adjusted for (pooled over) the strata of %s", strata) else character(0)))
    if (isTRUE(pairwise) && k > 2) {
      pr <- utils::combn(k, 2)
      rows <- list()
      for (kind in kinds) for (j in seq_len(ncol(pr))) {
        sel <- g %in% lv[pr[, j]]
        r <- pu_logrank(t[sel], ev[sel], g[sel], kind, if (has_s) st[sel] else NULL)
        rows[[length(rows) + 1]] <- list(labs[[kind]], lv[pr[1, j]], lv[pr[2, j]], r$chi, r$p)
      }
      tb <- pu_tbl("pairwise", "Pairwise Comparisons", list(pu_col("test", "", "text"), pu_col("g1", "Group 1", "text"), pu_col("g2", "Group 2", "text"),
        pu_col("chi", "χ²"), pu_col("p", "p", "number", "zto,pvalue")), rows, "p values are not adjusted for multiple comparisons")
      tb$columns[[1]]$combineBelow <- TRUE
      items[[length(items) + 1]] <- tb
    }
  }
  if (isTRUE(table)) {
    rows <- list()
    for (i in seq_len(k)) {
      sm <- summary(fits[[i]])
      if (length(sm$time) > 200) next
      for (r in seq_along(sm$time)) rows[[length(rows) + 1]] <- list(lv[i], sm$time[r], sm$n.risk[r], sm$n.event[r], sm$surv[r], sm$std.err[r])
    }
    if (length(rows)) {
      tb <- pu_tbl("table", "Survival Table", list(pu_col("group", if (has_g) group else "", "text"), pu_col("time", "Time"), pu_col("risk", "N at Risk", "integer"),
        pu_col("ne", "N of Events", "integer"), pu_col("surv", "Cumulative Survival"), pu_col("se", "SE")), rows, "Only times at which an event occurred are listed")
      tb$columns[[1]]$combineBelow <- TRUE
      items[[length(items) + 1]] <- tb
    }
  }
  if (isTRUE(plot)) {
    gg <- asNamespace("ggplot2")
    curve <- do.call(rbind, lapply(seq_len(k), function(i) {
      f <- fits[[i]]
      data.frame(g = lv[i], time = c(0, f$time), surv = c(1, f$surv), lo = c(1, f$lower), hi = c(1, f$upper), cens = c(0, f$n.censor))
    }))
    curve$g <- factor(curve$g, levels = lv)
    img <- pu_plot("kmPlot", "Survival Function", 520, 380, function() {
      pl <- gg$ggplot(curve, gg$aes(x = time, y = surv, linetype = g))
      if (isTRUE(ciPlot)) pl <- pl + gg$geom_step(gg$aes(y = lo), colour = "grey60", linewidth = 0.3) + gg$geom_step(gg$aes(y = hi), colour = "grey60", linewidth = 0.3)
      pl <- pl + gg$geom_step(colour = "black", linewidth = 0.7)
      if (isTRUE(censorMarks)) pl <- pl + gg$geom_point(data = curve[curve$cens > 0, , drop = FALSE], shape = 3, size = 2, colour = "black")
      pl <- pl + gg$scale_y_continuous(limits = c(0, 1)) + gg$labs(x = pu_label(time), y = pu_tx("Cumulative survival probability"), linetype = if (has_g) pu_label(group) else NULL) + pu_theme() +
        gg$theme(legend.key.width = grid::unit(32, "pt"))
      if (k == 1) pl <- pl + gg$theme(legend.position = "none")
      print(pl)
    })
    if (!is.null(img)) items[[length(items) + 1]] <- img
  }
  list(title = "Kaplan-Meier Survival Analysis", items = items, n = n)
}

# method："enter" 強迫進入；"forward" 向前（以分數檢定進入、概似比檢定移除）；"backward" 向後（概似比檢定移除）
# ref：類別共變數的參照組，"last"（SPSS 的預設）或 "first"
# tvars：與時間的交互作用（SPSS 的時間相依共變數 T_ * x）
pu_an_cox <- function(data, time, status, event = 1, covs = character(0), factors = character(0), strata = NULL, tvars = character(0),
                      method = "enter", pin = 0.05, pout = 0.10, ref = "last", ci = TRUE, ciWidth = 95, plot = FALSE) {
  covs <- as.character(covs); factors <- as.character(factors)
  tvars <- as.character(tvars)
  covs <- unique(c(covs, tvars))
  has_s <- !is.null(strata) && length(strata) == 1 && nzchar(strata) && !(strata %in% c(covs, factors))
  preds <- c(covs, factors)
  if (!length(preds)) stop("PU_NOPRED", call. = FALSE)
  sd <- pu_surv_data(data, time, status, event, c(preds, if (has_s) strata))
  d <- sd$d[, preds, drop = FALSE]
  safe <- stats::setNames(paste0("v", seq_along(preds)), preds)
  back <- stats::setNames(names(safe), unname(safe))
  names(d) <- unname(safe[names(d)])
  levs <- list()
  for (f in factors) {
    a <- pu_code_factor(d[[safe[[f]]]], ref, FALSE)
    d[[safe[[f]]]] <- a$f; levs[[safe[[f]]]] <- a$levels
  }
  d$.t <- sd$t; d$.e <- as.integer(sd$ev)
  if (has_s) d$.s <- droplevels(as.factor(sd$d[[strata]]))
  n <- nrow(d)
  # 每一項：公式片段與自由度
  terms <- unname(safe[preds])
  tdf <- vapply(preds, function(v) if (v %in% factors) length(levs[[safe[[v]]]]) - 1 else 1, 0)
  tlab <- preds
  for (v in tvars) { terms <- c(terms, sprintf("tt(%s)", safe[[v]])); tdf <- c(tdf, 1); tlab <- c(tlab, sprintf("T_ ✻ %s", v)) }
  nt <- length(terms)
  ttf <- function(x, t, ...) x * t
  fit <- function(S, init = NULL, iter = 20) {
    rhs <- c(terms[S], if (has_s) "survival::strata(.s)")
    fml <- stats::as.formula(sprintf("survival::Surv(.t, .e) ~ %s", if (length(rhs)) paste(rhs, collapse = " + ") else "1"))
    args <- list(formula = fml, data = d, ties = "breslow", control = survival::coxph.control(iter.max = iter))
    if (length(tvars)) args$tt <- ttf
    if (!is.null(init)) args$init <- init
    suppressWarnings(do.call(survival::coxph, args))
  }
  ll <- function(m) m$loglik[length(m$loglik)]
  steps <- list()
  S <- seq_len(nt)
  if (method %in% c("forward", "backward")) {
    if (pin > pout) stop("PU_STEPPIN", call. = FALSE)
    S <- if (method == "backward") seq_len(nt) else integer(0)
    cur <- fit(S)
    for (iter in seq_len(4 * nt + 10)) {
      changed <- FALSE
      if (method == "forward") {
        cand <- setdiff(seq_len(nt), S)
        if (length(cand)) {
          sc <- lapply(cand, function(j) {
            m1 <- tryCatch(fit(c(S, j), init = c(if (length(S)) stats::coef(cur) else numeric(0), rep(0, tdf[j])), iter = 0), error = function(e) NULL)
            if (is.null(m1) || !is.finite(m1$score)) return(c(NA_real_, Inf))
            c(m1$score, stats::pchisq(m1$score, tdf[j], lower.tail = FALSE))
          })
          ps <- vapply(sc, function(x) x[2], 0); j <- which.min(ps)
          if (ps[j] <= pin) {
            S <- c(S, cand[j]); cur <- fit(S); changed <- TRUE
            steps[[length(steps) + 1]] <- list(length(steps) + 1L, tlab[cand[j]], "", "Score", sc[[j]][1], as.integer(tdf[cand[j]]), ps[j], -2 * ll(cur))
          }
        }
      }
      if (method == "backward" || changed) {
        repeat {
          if (!length(S)) break
          lr <- lapply(S, function(j) { m0 <- fit(setdiff(S, j)); x <- 2 * (ll(cur) - ll(m0)); c(x, stats::pchisq(x, tdf[j], lower.tail = FALSE)) })
          ps <- vapply(lr, function(x) x[2], 0); j <- which.max(ps)
          if (ps[j] < pout) break
          rem <- S[j]; S <- S[-j]; cur <- fit(S); changed <- TRUE
          steps[[length(steps) + 1]] <- list(length(steps) + 1L, "", tlab[rem], "Likelihood ratio", lr[[j]][1], as.integer(tdf[rem]), ps[j], -2 * ll(cur))
        }
      }
      if (!changed) break
    }
    if (!length(S)) stop("PU_STEPNONE", call. = FALSE)
    S <- sort(S)
  }
  m <- fit(S)
  sm <- summary(m, conf.int = ciWidth / 100)
  items <- list()
  items[[1]] <- pu_tbl("cases", "Case Processing Summary", list(pu_col("k", "", "text"), pu_col("n", "N", "integer"), pu_col("pc", "Percent", "number", "pc")), list(
    list("Event", sum(sd$ev), sum(sd$ev) / n), list("Censored", sum(!sd$ev), sum(!sd$ev) / n), list("Total", n, 1)))
  if (method %in% c("forward", "backward")) {
    crit <- if (method == "forward") sprintf("Method: Forward stepwise (likelihood ratio). Probability for entry <= %s (score test), for removal >= %s (likelihood ratio test)", format(pin), format(pout))
            else sprintf("Method: Backward stepwise (likelihood ratio). Probability for removal >= %s", format(pout))
    items[[length(items) + 1]] <- pu_tbl("steps", "Variables Entered/Removed", list(pu_col("step", "Step", "integer"), pu_col("entered", "Variables Entered", "text"), pu_col("removed", "Variables Removed", "text"),
      pu_col("test", "Test", "text"), pu_col("chi", "χ²"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue"), pu_col("ll", "-2 Log Likelihood")),
      steps, c(crit, if (!length(steps)) "No variables were entered or removed" else character(0)))
  }
  om <- function(lab, x) list(lab, x[["test"]], as.integer(x[["df"]]), x[["pvalue"]])
  items[[length(items) + 1]] <- pu_tbl("omnibus", "Omnibus Tests of Model Coefficients", list(pu_col("test", "", "text"), pu_col("chi", "χ²"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")),
    list(om("Likelihood ratio test", sm$logtest), om("Wald test", sm$waldtest), om("Score test", sm$sctest)),
    c(sprintf("-2 Log Likelihood = %.3f", -2 * ll(m)), sprintf("Concordance = %.3f", sm$concordance[[1]]),
      if (has_s) sprintf("Stratified by %s: each stratum has its own baseline hazard", strata) else character(0)))
  co <- sm$coefficients; cf <- sm$conf.int
  label <- function(tn) {
    mt <- regmatches(tn, regexec("^tt\\((v[0-9]+)\\)$", tn))[[1]]
    if (length(mt) == 2) return(sprintf("T_ ✻ %s", back[[mt[2]]]))
    pu_coef_label(tn, back, levs)
  }
  cols <- list(pu_col("term", "Predictor", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"), pu_col("wald", "Wald"), pu_col("df", "df", "integer"),
               pu_col("p", "p", "number", "zto,pvalue"), pu_col("hr", "Hazard ratio"))
  if (isTRUE(ci)) cols <- c(cols, pu_ci_cols(ciWidth))
  items[[length(items) + 1]] <- pu_tbl("coef", "Model Coefficients", cols, lapply(seq_len(nrow(co)), function(i) {
    row <- list(label(rownames(co)[i]), co[i, "coef"], co[i, "se(coef)"], co[i, "z"]^2, 1L, co[i, "Pr(>|z|)"], co[i, "exp(coef)"])
    if (isTRUE(ci)) row <- c(row, list(cf[i, 3], cf[i, 4]))
    row
  }), c("Ties handled by the Breslow method", if (isTRUE(ci)) "Confidence interval is for the hazard ratio" else character(0),
        if (any(factors %in% preds[S[S <= length(preds)]])) sprintf("Categorical predictors are compared with their %s level (reference)", if (identical(ref, "first")) "first" else "last") else character(0),
        if (length(tvars)) "T_ is the survival time: a T_ ✻ x term lets the effect of x change with time" else character(0)))
  if (isTRUE(plot) && !length(tvars)) {
    gg <- asNamespace("ggplot2")
    sf <- survival::survfit(m)
    if (is.null(sf$strata)) curve <- data.frame(g = "1", time = c(0, sf$time), surv = c(1, sf$surv))
    else {
      sn <- rep(sub("^\\.s=", "", names(sf$strata)), sf$strata)
      curve <- do.call(rbind, lapply(unique(sn), function(l) data.frame(g = l, time = c(0, sf$time[sn == l]), surv = c(1, sf$surv[sn == l]))))
    }
    curve$g <- factor(curve$g, levels = unique(curve$g))
    img <- pu_plot("coxPlot", "Survival Function at Mean of Covariates", 520, 380, function() {
      pl <- gg$ggplot(curve, gg$aes(x = time, y = surv, linetype = g)) + gg$geom_step(colour = "black", linewidth = 0.7) +
        gg$scale_y_continuous(limits = c(0, 1)) + gg$labs(x = pu_label(time), y = pu_tx("Cumulative survival probability"), linetype = if (has_s) pu_label(strata) else NULL) + pu_theme() +
        gg$theme(legend.key.width = grid::unit(32, "pt"))
      if (nlevels(curve$g) == 1) pl <- pl + gg$theme(legend.position = "none")
      print(pl)
    })
    if (!is.null(img)) items[[length(items) + 1]] <- img
  }
  list(title = "Cox Regression", items = items, n = n)
}

# McNemar 精確檢定：以二項分配計算不一致的兩格（SPSS 交叉表的 McNemar 檢定即為此法）
pu_an_mcnemar_exact <- function(data, rows, cols) {
  ok <- !is.na(data[[rows]]) & !is.na(data[[cols]])
  a <- data[[rows]][ok]; b <- data[[cols]][ok]
  lv <- union(levels(droplevels(a)), levels(droplevels(b)))
  if (length(lv) != 2) return(list(title = "", items = list()))
  tab <- table(factor(as.character(a), levels = lv), factor(as.character(b), levels = lv))
  n12 <- tab[1, 2]; n21 <- tab[2, 1]
  p <- if (n12 + n21 == 0) 1 else stats::binom.test(n12, n12 + n21, 0.5)$p.value
  list(title = "", items = list(pu_tbl("mcnemarExact", "McNemar Exact Test", list(
    pu_col("b", sprintf("%s → %s", lv[1], lv[2]), "integer", superTitle = "Discordant pairs"), pu_col("c", sprintf("%s → %s", lv[2], lv[1]), "integer", superTitle = "Discordant pairs"),
    pu_col("n", "N", "integer"), pu_col("p", "Exact p (2-sided)", "number", "zto,pvalue")),
    list(list(as.integer(n12), as.integer(n21), as.integer(sum(tab)), p)), "Binomial distribution used")))
}
