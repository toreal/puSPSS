# ---- 區別分析（線性區別函數；數值與 SPSS DISCRIMINANT 的典型區別函數相同的定義） ----

# 因子各水準對應的原始數值代碼；不是數值變數時回傳 NULL
pu_level_codes <- function(name, levels_kept) {
  v <- .pu$meta[[name]]
  if (is.null(v) || !identical(v$type, "numeric")) return(NULL)
  f <- pu_column(name, "factor")
  x <- pu_column(name, "numeric")
  codes <- sort(unique(x[!is.na(x)]))
  if (length(codes) != nlevels(f)) return(NULL)
  codes[match(levels_kept, levels(f))]
}

pu_an_discrim <- function(data, group, vars, method = "enter", fin = 3.84, fout = 2.71, means = TRUE, univ = TRUE, boxM = FALSE, unstd = FALSE, structure = TRUE, fisher = FALSE, classify = TRUE, loo = FALSE, prior = "equal", plot = FALSE) {
  vars <- as.character(vars)
  ok <- stats::complete.cases(data[, c(group, vars), drop = FALSE])
  d <- data[ok, , drop = FALSE]
  g <- droplevels(d[[group]])
  lv <- levels(g); k <- length(lv); p <- length(vars); n <- nrow(d)
  if (k < 2) stop("must have 2 or more levels", call. = FALSE)
  if (n - k < p || n - k < 1) stop("too few observations", call. = FALSE)
  X <- as.matrix(d[, vars, drop = FALSE]); storage.mode(X) <- "double"
  ng <- as.numeric(table(g))
  gm <- rowsum(X, g, reorder = TRUE) / ng
  grand <- colMeans(X)
  W <- crossprod(X - gm[as.integer(g), , drop = FALSE])
  Tm <- crossprod(sweep(X, 2, grand))
  B <- Tm - W
  if (any(diag(W) <= 0)) stop("variance is zero", call. = FALSE)
  items <- list()
  add <- function(x) if (!is.null(x)) items[[length(items) + 1]] <<- x
  if (isTRUE(means)) {
    rows <- list()
    for (i in seq_len(k)) for (v in seq_len(p)) {
      xv <- X[as.integer(g) == i, v]
      rows[[length(rows) + 1]] <- list(lv[i], vars[v], mean(xv), stats::sd(xv), length(xv))
    }
    for (v in seq_len(p)) rows[[length(rows) + 1]] <- list("Total", vars[v], mean(X[, v]), stats::sd(X[, v]), n)
    t <- pu_tbl("gstats", "Group Statistics", list(pu_col("group", group, "text"), pu_col("var", "", "text"), pu_col("mean", "Mean"), pu_col("sd", "SD"), pu_col("n", "N", "integer")), rows)
    t$columns[[1]]$combineBelow <- TRUE
    add(t)
  }
  if (isTRUE(univ)) {
    rows <- lapply(seq_len(p), function(v) {
      wl <- W[v, v] / Tm[v, v]; f <- ((Tm[v, v] - W[v, v]) / (k - 1)) / (W[v, v] / (n - k))
      list(vars[v], wl, f, k - 1, n - k, stats::pf(f, k - 1, n - k, lower.tail = FALSE))
    })
    add(pu_tbl("univ", "Tests of Equality of Group Means", list(pu_col("var", "", "text"), pu_col("wilks", "Wilks' Lambda"), pu_col("F", "F"),
      pu_col("df1", "df1", "integer"), pu_col("df2", "df2", "integer"), pu_col("p", "p", "number", "zto,pvalue")), rows))
  }
  if (identical(method, "stepwise")) {
    # SPSS 的逐步法（Wilks' lambda）：每一步先移除「移除的 F」小於 fout 的變數，再加入「進入的 F」最大且不小於 fin 的變數
    if (fin <= fout) stop("PU_STEPFIN", call. = FALSE)
    ldet <- function(M, S) as.numeric(determinant(M[S, S, drop = FALSE], logarithm = TRUE)$modulus)
    wl <- function(S) if (!length(S)) 1 else exp(ldet(W, S) - ldet(Tm, S))
    f_enter <- function(j, S) { q <- length(S); lp <- wl(c(S, j)) / wl(S); ((n - k - q) / (k - 1)) * (1 - lp) / lp }
    f_remove <- function(j, S) { q <- length(S); lp <- wl(S) / wl(setdiff(S, j)); ((n - k - q + 1) / (k - 1)) * (1 - lp) / lp }
    tol <- function(j, S) { SJ <- c(S, j); inv <- tryCatch(solve(W[SJ, SJ, drop = FALSE]), error = function(e) NULL); if (is.null(inv)) 0 else 1 / (inv[length(SJ), length(SJ)] * W[j, j]) }
    S <- integer(0); steps <- list()
    for (iter in seq_len(4 * p + 10)) {
      changed <- FALSE
      if (length(S) > 1) {
        fr <- vapply(S, function(j) f_remove(j, S), 0)
        if (min(fr) < fout) {
          j <- S[which.min(fr)]; S <- setdiff(S, j)
          steps[[length(steps) + 1]] <- list(length(steps) + 1L, "", vars[j], wl(S), min(fr), length(S))
          changed <- TRUE
        }
      }
      cand <- setdiff(seq_len(p), S)
      if (length(cand) && n - k - length(S) >= 1) {
        fe <- vapply(cand, function(j) if (tol(j, S) < 0.001) -Inf else f_enter(j, S), 0)
        if (max(fe) >= fin) {
          j <- cand[which.max(fe)]; S <- c(S, j)
          steps[[length(steps) + 1]] <- list(length(steps) + 1L, vars[j], "", wl(S), max(fe), length(S))
          changed <- TRUE
        }
      }
      if (!changed) break
    }
    if (!length(S)) stop("PU_STEPNONE", call. = FALSE)
    add(pu_tbl("steps", "Variables Entered/Removed", list(pu_col("step", "Step", "integer"), pu_col("entered", "Variables Entered", "text"), pu_col("removed", "Variables Removed", "text"),
      pu_col("wilks", "Wilks' Lambda"), pu_col("f", "F to Enter/Remove"), pu_col("nv", "Number of Variables", "integer")), steps,
      c("At each step, the variable that minimizes the overall Wilks' Lambda is entered", sprintf("Minimum partial F to enter is %s; maximum partial F to remove is %s", format(fin), format(fout)))))
    rest <- setdiff(seq_len(p), S)
    rows <- c(lapply(S, function(j) list(vars[j], "In the analysis", tol(j, setdiff(S, j)), if (length(S) > 1) f_remove(j, S) else f_enter(j, integer(0)))),
              lapply(rest, function(j) list(vars[j], "Not in the analysis", tol(j, S), f_enter(j, S))))
    add(pu_tbl("stepvars", "Variables in the Analysis", list(pu_col("var", "", "text"), pu_col("st", "Status", "text"), pu_col("tol", "Tolerance"), pu_col("f", "F to Enter/Remove")), rows))
    S <- sort(S)
    vars <- vars[S]; p <- length(vars); X <- X[, S, drop = FALSE]; grand <- grand[S]; gm <- gm[, S, drop = FALSE]
    W <- W[S, S, drop = FALSE]; Tm <- Tm[S, S, drop = FALSE]; B <- Tm - W
  }
  if (isTRUE(boxM)) {
    Sp <- W / (n - k)
    gi <- as.integer(g)
    ld <- vapply(seq_len(k), function(i) {
      if (ng[i] <= p) return(NA_real_)
      Si <- stats::cov(X[gi == i, , drop = FALSE])
      dt <- determinant(Si, logarithm = TRUE)
      if (dt$sign <= 0 || !is.finite(dt$modulus)) NA_real_ else as.numeric(dt$modulus)
    }, 0)
    if (anyNA(ld)) {
      add(list(type = "text", name = "pu_note", title = "", content = "PU_BOXM_SINGULAR"))
    } else {
      M <- (n - k) * as.numeric(determinant(Sp, logarithm = TRUE)$modulus) - sum((ng - 1) * ld)
      c1 <- (sum(1 / (ng - 1)) - 1 / (n - k)) * (2 * p^2 + 3 * p - 1) / (6 * (p + 1) * (k - 1))
      c2 <- (sum(1 / (ng - 1)^2) - 1 / (n - k)^2) * (p - 1) * (p + 2) / (6 * (k - 1))
      df1 <- p * (p + 1) * (k - 1) / 2
      if (c2 > c1^2) { df2 <- (df1 + 2) / (c2 - c1^2); Fv <- M * (1 - c1 - df1 / df2) / df1 }
      else { df2 <- (df1 + 2) / (c1^2 - c2); bb <- df2 / (1 - c1 + 2 / df2); Fv <- df2 * M / (df1 * (bb - M)) }
      add(pu_tbl("boxM", "Box's Test of Equality of Covariance Matrices", list(pu_col("m", "Box's M"), pu_col("F", "F"), pu_col("df1", "df1", "integer"), pu_col("df2", "df2"), pu_col("p", "p", "number", "zto,pvalue")),
        list(list(M, Fv, df1, df2, stats::pf(Fv, df1, df2, lower.tail = FALSE))), "Tests the null hypothesis of equal population covariance matrices"))
    }
  }
  U <- tryCatch(chol(W), error = function(e) stop("computationally singular", call. = FALSE))
  Ui <- backsolve(U, diag(p))
  ev <- eigen(t(Ui) %*% B %*% Ui, symmetric = TRUE)
  nf <- min(k - 1, p)
  lam <- pmax(ev$values[seq_len(nf)], 0)
  raw <- Ui %*% ev$vectors[, seq_len(nf), drop = FALSE] * sqrt(n - k)
  std <- raw * sqrt(diag(W) / (n - k))
  # 正負號：讓每個函數中絕對值最大的標準化係數為正
  for (j in seq_len(nf)) if (std[which.max(abs(std[, j])), j] < 0) { raw[, j] <- -raw[, j]; std[, j] <- -std[, j] }
  const <- -as.numeric(grand %*% raw)
  fn <- as.character(seq_len(nf))
  fcols <- function(prefix = "f") lapply(seq_len(nf), function(j) pu_col(paste0(prefix, j), fn[j], superTitle = "Function"))
  tot <- sum(lam)
  add(pu_tbl("eigen", "Eigenvalues", list(pu_col("fn", "Function", "text"), pu_col("ev", "Eigenvalue"), pu_col("pc", "% of Variance", "number", "pc"),
    pu_col("cum", "Cumulative %", "number", "pc"), pu_col("cc", "Canonical Correlation")),
    lapply(seq_len(nf), function(j) list(fn[j], lam[j], if (tot > 0) lam[j] / tot else NA_real_, if (tot > 0) sum(lam[seq_len(j)]) / tot else NA_real_, sqrt(lam[j] / (1 + lam[j]))))))
  add(pu_tbl("wilks", "Wilks' Lambda", list(pu_col("test", "Test of Function(s)", "text"), pu_col("wilks", "Wilks' Lambda"), pu_col("chi", "χ²"),
    pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")),
    lapply(seq_len(nf), function(m) {
      wl <- prod(1 / (1 + lam[m:nf])); chi <- -(n - 1 - (p + k) / 2) * log(wl); df <- (p - m + 1) * (k - m)
      list(if (m < nf) sprintf("%d through %d", m, nf) else as.character(m), wl, chi, df, stats::pchisq(chi, df, lower.tail = FALSE))
    })))
  mat <- function(name, title, M, rn, notes = character(0)) pu_tbl(name, title, c(list(pu_col("var", "", "text")), fcols()),
    lapply(seq_len(nrow(M)), function(i) c(list(rn[i]), as.list(unname(M[i, ])))), notes)
  add(mat("std", "Standardized Canonical Discriminant Function Coefficients", std, vars))
  if (isTRUE(structure)) {
    sdw <- sqrt(diag(W))
    add(mat("struct", "Structure Matrix", (W / outer(sdw, sdw)) %*% std, vars, "Pooled within-groups correlations between discriminating variables and standardized canonical discriminant functions"))
  }
  if (isTRUE(unstd)) add(mat("unstd", "Canonical Discriminant Function Coefficients", rbind(raw, const), c(vars, "(Constant)"), "Unstandardized coefficients"))
  cent <- sweep(gm, 2, grand) %*% raw
  t <- mat("centroids", "Functions at Group Centroids", cent, lv)
  t$columns[[1]]$title <- group
  add(t)
  if (isTRUE(fisher)) {
    # Fisher 線性區別（分類）函數：每一組一條，觀察值歸入函數值最大的那一組
    Spi <- solve(W / (n - k))
    cf <- Spi %*% t(gm)
    prf <- if (identical(prior, "size")) ng / n else rep(1 / k, k)
    cst <- -0.5 * colSums(t(gm) * cf) + log(prf)
    Mf <- rbind(cf, cst)
    rn <- c(vars, "(Constant)")
    add(pu_tbl("fisher", "Classification Function Coefficients", c(list(pu_col("var", "", "text")), lapply(seq_len(k), function(j) pu_col(paste0("g", j), lv[j], superTitle = group))),
      lapply(seq_len(nrow(Mf)), function(i) c(list(rn[i]), as.list(unname(Mf[i, ])))), "Fisher's linear discriminant functions"))
  }
  saved <- list()
  Z <- sweep(X, 2, grand) %*% raw
  if (isTRUE(classify)) {
    pr <- if (identical(prior, "size")) ng / n else rep(1 / k, k)
    d2 <- vapply(seq_len(k), function(i) rowSums(sweep(Z, 2, cent[i, ])^2), numeric(n))
    if (is.null(dim(d2))) d2 <- matrix(d2, nrow = n)
    score <- sweep(-d2 / 2, 2, log(pr), "+")
    pred <- max.col(score, ties.method = "first")
    tab <- table(factor(as.integer(g), levels = seq_len(k)), factor(pred, levels = seq_len(k)))
    pcols <- function(type, format) c(list(pu_col("actual", group, "text")),
      lapply(seq_len(k), function(j) pu_col(paste0("p", j), lv[j], type, format, superTitle = "Predicted Group Membership")), list(pu_col("total", "Total", type, format)))
    add(pu_tbl("class", "Classification Results", pcols("integer", ""),
      lapply(seq_len(k), function(i) c(list(lv[i]), as.list(as.integer(tab[i, ])), list(as.integer(ng[i])))), c(
      sprintf("%.1f%% of original grouped cases correctly classified", 100 * sum(diag(tab)) / n),
      if (identical(prior, "size")) "Prior probabilities computed from group sizes" else "Prior probabilities: all groups equal")))
    add(pu_tbl("classPc", "Classification Results (%)", pcols("number", "pc"),
      lapply(seq_len(k), function(i) c(list(lv[i]), as.list(as.numeric(tab[i, ]) / ng[i]), list(1)))))
    if (isTRUE(loo)) {
      # 逐一剔除（交叉驗證）：每個觀察值都以「不含自己」的資料所得的函數分類
      gi <- as.integer(g); cv <- integer(n)
      for (i in seq_len(n)) {
        a <- gi[i]
        if (ng[a] < 2) { cv[i] <- NA_integer_; next }
        dv <- X[i, ] - gm[a, ]
        Wi <- W - (ng[a] / (ng[a] - 1)) * tcrossprod(dv)
        gmi <- gm; gmi[a, ] <- (ng[a] * gm[a, ] - X[i, ]) / (ng[a] - 1)
        Si <- tryCatch(solve(Wi / (n - 1 - k)), error = function(e) NULL)
        if (is.null(Si)) { cv[i] <- NA_integer_; next }
        ngi <- ng; ngi[a] <- ngi[a] - 1
        pri <- if (identical(prior, "size")) ngi / (n - 1) else pr
        dd <- vapply(seq_len(k), function(j) { z <- X[i, ] - gmi[j, ]; as.numeric(t(z) %*% Si %*% z) }, 0)
        cv[i] <- which.max(-dd / 2 + log(pri))
      }
      okc <- !is.na(cv)
      tabc <- table(factor(gi[okc], levels = seq_len(k)), factor(cv[okc], levels = seq_len(k)))
      ngc <- as.numeric(rowSums(tabc))
      add(pu_tbl("classCv", "Classification Results (Cross-validated)", pcols("integer", ""),
        lapply(seq_len(k), function(i) c(list(lv[i]), as.list(as.integer(tabc[i, ])), list(as.integer(ngc[i])))), c(
        sprintf("%.1f%% of cross-validated grouped cases correctly classified", 100 * sum(diag(tabc)) / sum(tabc)),
        "In cross validation, each case is classified by the functions derived from all cases other than that case")))
      add(pu_tbl("classCvPc", "Classification Results (Cross-validated, %)", pcols("number", "pc"),
        lapply(seq_len(k), function(i) c(list(lv[i]), as.list(as.numeric(tabc[i, ]) / ngc[i]), list(1)))))
    }
    codes <- pu_level_codes(group, lv)
    member <- rep(NA_real_, nrow(data)); member[ok] <- if (is.null(codes)) pred else codes[pred]
    saved[[1]] <- list(name = pu_tx("PredictedGroup"), label = sprintf(pu_tx("Predicted group from discriminant analysis (%s)"), group), values = member)
  }
  sc <- rep(NA_real_, nrow(data)); sc[ok] <- Z[, 1]
  saved[[length(saved) + 1]] <- list(name = pu_tx("DiscScore1"), label = pu_tx("Scores on discriminant function 1"), values = sc)
  if (isTRUE(plot)) {
    gg <- asNamespace("ggplot2")
    shapes <- rep(c(1, 16, 2, 17, 0, 15, 5, 4), length.out = k)
    add(pu_plot("scores", "Canonical Discriminant Functions", 480, 380, function() {
      if (nf >= 2) {
        dd <- data.frame(x = Z[, 1], y = Z[, 2], g = g)
        cd <- data.frame(x = cent[, 1], y = cent[, 2])
        pl <- gg$ggplot(dd, gg$aes(x = x, y = y, shape = g)) + gg$geom_point(size = 2, colour = "grey25") +
          gg$geom_point(data = cd, gg$aes(x = x, y = y), inherit.aes = FALSE, shape = 3, size = 5, stroke = 1.5, colour = "black") +
          gg$scale_shape_manual(values = shapes) + gg$labs(x = pu_tx("Function 1"), y = pu_tx("Function 2"), shape = pu_label(group)) + pu_theme()
      } else {
        dd <- data.frame(x = Z[, 1], g = g)
        pl <- gg$ggplot(dd, gg$aes(x = g, y = x)) + gg$geom_boxplot(fill = "grey72", colour = "grey15", width = 0.5, outlier.shape = 1) +
          gg$labs(x = pu_label(group), y = pu_tx("Scores on discriminant function 1")) + pu_theme()
      }
      print(pl)
    }))
  }
  list(title = "Discriminant Analysis", items = items, saved = saved, n = n)
}
