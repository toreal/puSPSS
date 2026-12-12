# ---- 集群分析（jmv 未提供；以 R 內建的 stats::kmeans 與 stats::hclust 計算） ----

pu_col <- function(name, title, type = "number", format = "", superTitle = NULL) {
  list(name = name, title = title, superTitle = superTitle, type = type, format = format, combineBelow = FALSE)
}

# rows: 每一列是一個 list，值的順序與 cols 相同
pu_tbl <- function(name, title, cols, rows, notes = character(0)) {
  list(type = "table", name = name, title = title, columns = cols,
       rows = lapply(rows, function(r) lapply(unname(r), function(v) list(v = v))),
       notes = as.list(notes))
}

# 取出分析用的數值矩陣：整列排除遺漏值，必要時標準化
pu_cluster_matrix <- function(data, vars, standardize) {
  x <- as.matrix(data[, vars, drop = FALSE])
  storage.mode(x) <- "double"
  ok <- stats::complete.cases(x)
  xs <- x[ok, , drop = FALSE]
  if (isTRUE(standardize) && nrow(xs) > 1) {
    s <- apply(xs, 2, stats::sd)
    if (any(!is.finite(s) | s == 0)) stop("variance is zero", call. = FALSE)
    xs <- scale(xs)
    attr(xs, "scaled:center") <- NULL
    attr(xs, "scaled:scale") <- NULL
  }
  list(x = xs, ok = ok)
}

pu_cluster_sizes <- function(cl, k, n_missing) {
  n <- length(cl)
  rows <- lapply(seq_len(k), function(j) list(as.character(j), sum(cl == j), sum(cl == j) / n))
  rows[[k + 1]] <- list("Valid", n, NA)
  rows[[k + 2]] <- list("Missing", n_missing, NA)
  pu_tbl("sizes", "Number of Cases in each Cluster",
         list(pu_col("cluster", "Cluster", "text"), pu_col("n", "N", "integer"), pu_col("pc", "% of Total", "number", "pc")), rows)
}

pu_cluster_centers <- function(name, title, centers, vars, notes = character(0)) {
  k <- nrow(centers)
  cols <- c(list(pu_col("var", "", "text")), lapply(seq_len(k), function(j) pu_col(paste0("c", j), as.character(j), superTitle = "Cluster")))
  rows <- lapply(seq_along(vars), function(i) c(list(vars[i]), as.list(unname(centers[, i]))))
  pu_tbl(name, title, cols, rows, notes)
}

# SPSS QUICK CLUSTER 的演算法（依 IBM SPSS Statistics Algorithms 文件）：
# 1. 依資料順序選出彼此分得夠開的 k 個觀察值當起始中心；
# 2. 反覆把觀察值指派給最近的中心、再以各群平均數更新中心，直到中心不再移動或達到迭代上限。
pu_kmeans_spss <- function(x, k, maxit = 10) {
  n <- nrow(x)
  cen <- x[seq_len(k), , drop = FALSE]
  d2c <- function(v) sqrt(colSums((t(cen) - v)^2))
  if (n > k) for (i in (k + 1):n) {
    xk <- x[i, ]
    d <- d2c(xk)
    dc <- as.matrix(stats::dist(cen)); diag(dc) <- Inf
    mn <- which(dc == min(dc), arr.ind = TRUE)[1, ]
    if (min(d) > min(dc)) {
      # 比最近的兩個中心之間還遠：取代這兩個中心裡離它較近的那一個
      r <- if (d[mn[1]] < d[mn[2]]) mn[1] else mn[2]
      cen[r, ] <- xk
    } else {
      o <- order(d); q <- o[1]; p2 <- o[2]
      if (d[p2] > min(dc[q, ])) cen[q, ] <- xk
    }
  }
  initial <- cen
  assign <- function(cen) {
    d <- vapply(seq_len(k), function(j) rowSums(sweep(x, 2, cen[j, ])^2), numeric(n))
    max.col(-matrix(d, nrow = n), ties.method = "first")
  }
  history <- list(); converged <- FALSE
  for (it in seq_len(maxit)) {
    cl <- assign(cen)
    new <- cen
    for (j in seq_len(k)) if (any(cl == j)) new[j, ] <- colMeans(x[cl == j, , drop = FALSE])
    change <- sqrt(rowSums((new - cen)^2))
    history[[it]] <- change
    cen <- new
    if (max(change) < 1e-12) { converged <- TRUE; break }
  }
  cl <- assign(cen)
  final <- cen
  for (j in seq_len(k)) if (any(cl == j)) final[j, ] <- colMeans(x[cl == j, , drop = FALSE])
  list(cluster = cl, centers = final, initial = initial, history = history, converged = converged)
}

pu_an_kmeans <- function(data, vars, k = 3, standardize = FALSE, init = "spss", maxit = 10, initial = FALSE, history = FALSE, anova = TRUE, dist = FALSE, plot = FALSE) {
  k <- as.integer(k)
  m <- pu_cluster_matrix(data, vars, standardize)
  xs <- m$x
  n <- nrow(xs)
  if (n <= k || nrow(unique(xs)) < k) stop("PU_CLUSTFEW", call. = FALSE)
  note <- if (isTRUE(standardize)) "Variables were standardized (z scores) before clustering" else character(0)
  items <- list()
  if (identical(init, "random")) {
    # 起始中心為隨機抽取；固定亂數種子並取 25 組起始值中最佳者，讓每次執行的結果相同
    old <- if (exists(".Random.seed", envir = globalenv())) get(".Random.seed", envir = globalenv()) else NULL
    on.exit(if (is.null(old)) suppressWarnings(rm(".Random.seed", envir = globalenv())) else assign(".Random.seed", old, envir = globalenv()))
    set.seed(20240101)
    km <- stats::kmeans(xs, centers = k, nstart = 25, iter.max = 100)
    # 集群編號依第一個變數的中心由小到大重新排列，方便解讀
    ord <- order(km$centers[, 1], seq_len(k))
    cl <- match(km$cluster, ord)
    centers <- km$centers[ord, , drop = FALSE]
  } else {
    km <- pu_kmeans_spss(xs, k, max(1L, as.integer(maxit)))
    cl <- km$cluster; centers <- km$centers
    if (length(unique(cl)) < k) stop("PU_CLUSTFEW", call. = FALSE)
    if (!km$converged) warning("PU_KM_MAXIT", call. = FALSE)
    if (isTRUE(initial)) items[[length(items) + 1]] <- pu_cluster_centers("initial", "Initial Cluster Centers", km$initial, vars)
    if (isTRUE(history)) {
      cols <- c(list(pu_col("it", "Iteration", "integer")), lapply(seq_len(k), function(j) pu_col(paste0("c", j), as.character(j), "number", "", superTitle = "Change in Cluster Centers")))
      items[[length(items) + 1]] <- pu_tbl("history", "Iteration History", cols,
        lapply(seq_along(km$history), function(i) c(list(i), as.list(km$history[[i]]))),
        if (km$converged) "Convergence achieved: no change in cluster centers" else sprintf("Iterations stopped because the maximum number of iterations (%d) was performed", as.integer(maxit)))
    }
  }
  items <- c(items, list(
    pu_cluster_centers("centers", "Final Cluster Centers", centers, vars, note),
    pu_cluster_sizes(cl, k, sum(!m$ok))
  ))
  if (isTRUE(dist)) {
    d <- as.matrix(stats::dist(centers))
    cols <- c(list(pu_col("cluster", "Cluster", "text")), lapply(seq_len(k), function(j) pu_col(paste0("c", j), as.character(j))))
    rows <- lapply(seq_len(k), function(i) c(list(as.character(i)), lapply(seq_len(k), function(j) if (i == j) NA else d[i, j])))
    items[[length(items) + 1]] <- pu_tbl("dist", "Distances between Final Cluster Centers", cols, rows)
  }
  if (isTRUE(anova)) {
    g <- factor(cl, levels = seq_len(k))
    rows <- lapply(seq_along(vars), function(i) {
      y <- xs[, i]
      gm <- tapply(y, g, mean); gn <- as.numeric(table(g))
      ssb <- sum(gn * (gm - mean(y))^2); ssw <- sum((y - gm[cl])^2)
      df1 <- k - 1; df2 <- n - k
      f <- (ssb / df1) / (ssw / df2)
      list(vars[i], ssb / df1, df1, ssw / df2, df2, f, stats::pf(f, df1, df2, lower.tail = FALSE))
    })
    items[[length(items) + 1]] <- pu_tbl("anova", "ANOVA", list(
      pu_col("var", "", "text"),
      pu_col("ms1", "Mean Square", superTitle = "Cluster"), pu_col("df1", "df", "integer", superTitle = "Cluster"),
      pu_col("ms2", "Mean Square", superTitle = "Error"), pu_col("df2", "df", "integer", superTitle = "Error"),
      pu_col("F", "F"), pu_col("p", "p", "number", "zto,pvalue")
    ), rows, "The F tests should be used only for descriptive purposes because the clusters have been chosen to maximize the differences among cases in different clusters")
  }
  if (isTRUE(plot)) {
    gg <- asNamespace("ggplot2")
    d <- data.frame(
      var = factor(rep(vars, each = k), levels = vars),
      cl = factor(rep(seq_len(k), times = length(vars))),
      y = as.vector(centers)
    )
    p <- gg$ggplot(d, gg$aes(x = var, y = y, group = cl, linetype = cl, shape = cl)) +
      gg$geom_line(colour = "grey15", linewidth = 0.6) + gg$geom_point(size = 3, colour = "black", fill = "white") +
      gg$scale_shape_manual(values = rep(c(21, 16, 24, 15, 23, 17, 25, 4), length.out = k)) +
      gg$labs(x = NULL, y = if (isTRUE(standardize)) pu_tx("Cluster centers (z scores)") else pu_tx("Cluster centers"), linetype = pu_tx("Cluster"), shape = pu_tx("Cluster")) + pu_theme() +
      gg$theme(legend.title = gg$element_text(margin = gg$margin(r = 10)), legend.key.width = grid::unit(28, "pt"))
    w <- max(480, min(900, 90 * length(vars) + 120)); h <- 360
    s <- svglite::svgstring(width = w / 72, height = h / 72, standalone = TRUE)
    print(p)
    grDevices::dev.off()
    items[[length(items) + 1]] <- list(type = "image", name = "centersPlot", title = "Cluster Centers Plot", svg = as.character(s()), width = w, height = h)
  }
  member <- rep(NA_real_, nrow(data)); member[m$ok] <- cl
  list(title = "K-Means Cluster Analysis", items = items,
       saved = list(list(name = pu_tx("Cluster"), label = sprintf(pu_tx("K-means cluster membership (%d clusters)"), k), values = member)))
}

# 組內連結（SPSS 的 WAVERAGE）：每一步合併「合併後群內所有成對距離的平均」最小的兩群。
# stats::hclust 沒有這個方法，這裡自行凝聚，回傳與 hclust 相同結構的物件。
pu_hclust_within <- function(dm) {
  D <- as.matrix(dm); n <- nrow(D)
  S <- D; diag(S) <- 0
  W <- numeric(n); N <- rep(1, n); id <- -seq_len(n); active <- rep(TRUE, n)
  merge <- matrix(0L, n - 1, 2); height <- numeric(n - 1)
  for (s in seq_len(n - 1)) {
    a <- which(active)
    NN <- outer(N[a], N[a], "+")
    val <- (outer(W[a], W[a], "+") + S[a, a, drop = FALSE]) / (NN * (NN - 1) / 2)
    val[lower.tri(val, diag = TRUE)] <- Inf
    ij <- arrayInd(which.min(val), dim(val))
    i <- a[ij[1]]; j <- a[ij[2]]
    pr <- c(id[i], id[j])
    merge[s, ] <- if (all(pr < 0)) sort(pr, decreasing = TRUE) else if (any(pr < 0)) c(min(pr), max(pr)) else sort(pr)
    height[s] <- val[ij[1], ij[2]]
    W[i] <- W[i] + W[j] + S[i, j]; N[i] <- N[i] + N[j]
    S[i, ] <- S[i, ] + S[j, ]; S[, i] <- S[i, ]; S[i, i] <- 0
    active[j] <- FALSE; id[i] <- s
  }
  ord <- integer(0); stack <- n - 1L
  while (length(stack)) {
    x <- stack[1]; stack <- stack[-1]
    if (x < 0) ord <- c(ord, -x) else stack <- c(merge[x, 1], merge[x, 2], stack)
  }
  structure(list(merge = merge, height = height, order = ord, labels = NULL, method = "within", dist.method = "custom"), class = "hclust")
}

pu_an_hclust <- function(data, vars, method = "average", measure = "seuclid", power = 3, k = 3, standardize = FALSE, schedule = TRUE, scheduleAll = FALSE, membership = FALSE, means = TRUE, dendPlot = TRUE) {
  k <- as.integer(k)
  rows_in <- .pu$cur_rows
  m <- pu_cluster_matrix(data, vars, standardize)
  xs <- m$x
  n <- nrow(xs)
  if (n <= k || n < 3) stop("PU_CLUSTFEW", call. = FALSE)
  if (n > 5000) stop("PU_CLUSTBIG", call. = FALSE)
  # 觀察值編號採資料檢視的列號
  case <- if (length(rows_in) == nrow(data)) rows_in[m$ok] else seq_len(n)
  hm <- switch(method, average = "average", single = "single", complete = "complete", centroid = "centroid", median = "median", ward = "ward.D", within = "within",
               stop("PU_BADMETHOD", call. = FALSE))
  if (method == "within" && n > 500) stop("PU_WITHINBIG", call. = FALSE)
  # 相似性量數（Pearson 相關、餘弦）：以 1 - 相似性 當作距離凝聚，係數欄再換回相似性
  sim <- measure %in% c("pearson", "cosine")
  if (sim && method %in% c("ward", "centroid", "median")) stop("PU_SIMMETHOD", call. = FALSE)
  if (sim && ncol(xs) < 2) stop("PU_SIMVARS", call. = FALSE)
  # 距離量數；預設為歐氏距離平方（SPSS 階層集群的預設）
  dm <- switch(measure, seuclid = stats::dist(xs)^2, euclid = stats::dist(xs), block = stats::dist(xs, method = "manhattan"),
               chebychev = stats::dist(xs, method = "maximum"),
               minkowski = stats::dist(xs, method = "minkowski", p = max(1, as.numeric(power))),
               pearson = {
                 r <- suppressWarnings(stats::cor(t(xs)))
                 if (anyNA(r)) stop("PU_SIMCONST", call. = FALSE)
                 stats::as.dist(1 - r)
               },
               cosine = {
                 nr <- sqrt(rowSums(xs^2))
                 if (any(nr == 0)) stop("PU_SIMCONST", call. = FALSE)
                 stats::as.dist(1 - tcrossprod(xs) / outer(nr, nr))
               },
               stop("PU_BADMETHOD", call. = FALSE))
  mlabel <- c(seuclid = pu_tx("Squared Euclidean distance"), euclid = pu_tx("Euclidean distance"), block = pu_tx("City-block distance"), chebychev = pu_tx("Chebychev distance"), minkowski = pu_tx("Minkowski distance"), pearson = pu_tx("1 − Pearson correlation"), cosine = pu_tx("1 − cosine"))[[measure]]
  hc <- if (method == "within") pu_hclust_within(dm) else stats::hclust(dm, method = hm)
  # Ward 法的係數為累積的組內誤差平方和（與 SPSS 相同）；其餘方法為合併時的距離（相似性量數則為相似性）
  coef <- if (method == "ward") cumsum(hc$height) / 2 else if (sim) 1 - hc$height else hc$height
  cl <- stats::cutree(hc, k = k)
  cl <- match(cl, unique(cl))
  items <- list()
  if (isTRUE(schedule)) {
    nm <- nrow(hc$merge)
    lab <- integer(nm); c1 <- integer(nm); c2 <- integer(nm); f1 <- integer(nm); f2 <- integer(nm); nxt <- integer(nm)
    for (s in seq_len(nm)) {
      a <- hc$merge[s, 1]; b <- hc$merge[s, 2]
      la <- if (a < 0) case[-a] else lab[a]; lb <- if (b < 0) case[-b] else lab[b]
      fa <- if (a < 0) 0L else a; fb <- if (b < 0) 0L else b
      if (a > 0) nxt[a] <- s
      if (b > 0) nxt[b] <- s
      if (la > lb) { t <- la; la <- lb; lb <- t; t <- fa; fa <- fb; fb <- t }
      c1[s] <- la; c2[s] <- lb; f1[s] <- fa; f2[s] <- fb; lab[s] <- la
    }
    brief <- nm > 60 && !(isTRUE(scheduleAll) && nm <= 1000)
    show <- if (brief) seq.int(nm - 29, nm) else seq_len(nm)
    rows <- lapply(show, function(s) list(s, c1[s], c2[s], coef[s], f1[s], f2[s], nxt[s]))
    items[[length(items) + 1]] <- pu_tbl("schedule", "Agglomeration Schedule", list(
      pu_col("stage", "Stage", "integer"),
      pu_col("c1", "Cluster 1", "integer", superTitle = "Cluster Combined"), pu_col("c2", "Cluster 2", "integer", superTitle = "Cluster Combined"),
      pu_col("coef", "Coefficients"),
      pu_col("f1", "Cluster 1", "integer", superTitle = "Stage Cluster First Appears"), pu_col("f2", "Cluster 2", "integer", superTitle = "Stage Cluster First Appears"),
      pu_col("next", "Next Stage", "integer")
    ), rows, c(
      if (sim) "Coefficients are similarities: larger values mean the clusters combined are more alike" else character(0),
      if (brief) sprintf("Only the last 30 of %d stages are shown", nm) else character(0),
      if (isTRUE(standardize)) "Variables were standardized (z scores) before clustering" else character(0)
    ))
  }
  if (isTRUE(membership)) {
    if (n > 1000) items[[length(items) + 1]] <- list(type = "text", name = "pu_note", title = "", content = "PU_MEMBERBIG")
    else items[[length(items) + 1]] <- pu_tbl("membership", "Cluster Membership", list(pu_col("case", "Case", "integer"), pu_col("cl", sprintf("%d Clusters", k), "integer")),
      lapply(seq_len(n), function(i) list(case[i], cl[i])))
  }
  items[[length(items) + 1]] <- pu_cluster_sizes(cl, k, sum(!m$ok))
  if (isTRUE(means)) {
    centers <- do.call(rbind, lapply(seq_len(k), function(j) colMeans(xs[cl == j, , drop = FALSE])))
    items[[length(items) + 1]] <- pu_cluster_centers("means", "Cluster Means", centers, vars)
  }
  if (isTRUE(dendPlot)) {
    w <- 560; h <- 400
    s <- svglite::svgstring(width = w / 72, height = h / 72, standalone = TRUE)
    graphics::par(mar = c(if (n <= 60) 3 else 1, 4.5, 1, 1), las = 1, mgp = c(3.3, 0.7, 0))
    # 觀察值不超過 60 個時在葉節點標出列號
    plot(hc, labels = if (n <= 60) case else FALSE, hang = -1, main = "", sub = "", xlab = "",
         ylab = if (method == "ward") pu_tx("Fusion distance (Ward)") else sprintf(pu_tx("Fusion distance (%s)"), mlabel), cex = if (n <= 30) 0.85 else 0.6, cex.axis = 0.85, cex.lab = 0.95)
    if (k >= 2) tryCatch(stats::rect.hclust(hc, k = k, border = "grey45"), error = function(e) NULL)
    grDevices::dev.off()
    items[[length(items) + 1]] <- list(type = "image", name = "dend", title = "Dendrogram", svg = as.character(s()), width = w, height = h)
  }
  member <- rep(NA_real_, nrow(data)); member[m$ok] <- cl
  list(title = "Hierarchical Cluster Analysis", items = items,
       saved = list(list(name = pu_tx("Cluster"), label = sprintf(pu_tx("Hierarchical cluster membership (%d clusters)"), k), values = member)))
}
