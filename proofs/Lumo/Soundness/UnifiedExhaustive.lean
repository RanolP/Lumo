import Lumo.Soundness.UnifiedDecide
import Lumo.Soundness.UnifiedTypes

set_option linter.unusedSimpArgs false

/-! Deciding `Exhaustive`: a pattern-matrix coverage check, exact for every value type.
Patterns see only tags and tuple structure, so a column of a recursive, thunk, or
capability type is matched only by captures, and only its inhabitation matters. -/
namespace Lumo.Soundness.Unified

/-! Inhabitation. Type variables are bound by `mu`, and a least fixed point of one
variable is inhabited exactly when its body is inhabited with the variable empty. -/

mutual
def VTy.inh : VTy → Bool
  | .tag _ | .thunk _ | .cap _ => true
  | .tuple ts => VTys.inh ts
  | .union a b => a.inh || b.inh
  | .bot_v | .var _ => false
  | .mu _ t => t.inh
def VTys.inh : List VTy → Bool
  | [] => true
  | t :: ts => t.inh && VTys.inh ts
end

mutual
theorem VTy.inh_subst (x : String) {u : VTy} (hu : u.inh = false) :
    ∀ t : VTy, (t.subst x u).inh = t.inh
  | .tag _ => by simp [VTy.subst, VTy.inh]
  | .tuple ts => by simp [VTy.subst, VTy.inh, VTys.inh_subst x hu ts]
  | .union a b => by simp [VTy.subst, VTy.inh, VTy.inh_subst x hu a, VTy.inh_subst x hu b]
  | .bot_v => by simp [VTy.subst, VTy.inh]
  | .var y => by by_cases h : x = y <;> simp [VTy.subst, h, VTy.inh, hu]
  | .mu y t => by by_cases h : x = y <;> simp [VTy.subst, h, VTy.inh, VTy.inh_subst x hu t]
  | .thunk _ => by simp [VTy.subst, VTy.inh]
  | .cap _ => by simp [VTy.subst, VTy.inh]
theorem VTys.inh_subst (x : String) {u : VTy} (hu : u.inh = false) :
    ∀ ts : List VTy, VTys.inh (VTys.subst x u ts) = VTys.inh ts
  | [] => by simp [VTys.subst, VTys.inh]
  | t :: ts => by simp [VTys.subst, VTys.inh, VTy.inh_subst x hu t, VTys.inh_subst x hu ts]
end

theorem shapeS_inh (h : ShapeS t v) : t.inh = true := by
  induction h using ShapeS.rec (motive_2 := fun ts _ _ => VTys.inh ts = true) with
  | tag => rfl
  | tuple _ ih => simpa [VTy.inh] using ih
  | left _ ih => simp [VTy.inh, ih]
  | right _ ih => simp [VTy.inh, ih]
  | thunk => rfl
  | cap => rfl
  | @roll w x t _ _ _ ih =>
    simp only [VTy.inh]
    cases hti : t.inh
    · have hm : (VTy.mu x t).inh = false := by simp [VTy.inh, hti]
      rw [VTy.inh_subst x hm t, hti] at ih
      exact ih
    · rfl
  | nil => rfl
  | cons _ _ ih1 ih2 => simp [VTys.inh, ih1, ih2]

/-- Sequential substitution, to unfold nested `mu` binders. -/
def substAll (σ : List (String × VTy)) (t : VTy) : VTy := σ.foldl (fun t p => t.subst p.1 p.2) t

theorem substAll_cons : substAll ((x, u) :: σ) t = substAll σ (t.subst x u) := rfl

theorem substAll_append : substAll (σ ++ τ) t = substAll τ (substAll σ t) := by
  simp [substAll, List.foldl_append]

theorem VTys.subst_eq_map (x : String) (u : VTy) :
    ∀ ts : List VTy, VTys.subst x u ts = ts.map (·.subst x u)
  | [] => rfl
  | t :: ts => by simp [VTys.subst, VTys.subst_eq_map x u ts]

theorem substAll_tag (n : String) : ∀ σ, substAll σ (.tag n) = .tag n
  | [] => rfl
  | (x, u) :: σ => by rw [substAll_cons]; simp only [VTy.subst]; exact substAll_tag n σ

theorem substAll_cap (c : Effects.CapRef) : ∀ σ, substAll σ (.cap c) = .cap c
  | [] => rfl
  | (x, u) :: σ => by rw [substAll_cons]; simp only [VTy.subst]; exact substAll_cap c σ

theorem substAll_thunk : ∀ σ (r : CTy), ∃ r', substAll σ (.thunk r) = .thunk r'
  | [], r => ⟨r, rfl⟩
  | (x, u) :: σ, r => by rw [substAll_cons]; simp only [VTy.subst]; exact substAll_thunk σ _

theorem substAll_union : ∀ σ (a b : VTy), substAll σ (.union a b) = .union (substAll σ a) (substAll σ b)
  | [], _, _ => rfl
  | (x, u) :: σ, a, b => by rw [substAll_cons]; simp only [VTy.subst]; exact substAll_union σ _ _

theorem substAll_tuple : ∀ σ (ts : List VTy), substAll σ (.tuple ts) = .tuple (ts.map (substAll σ))
  | [], ts => by rw [show (substAll [] : VTy → VTy) = id from rfl, List.map_id]; rfl
  | (x, u) :: σ, ts => by
    rw [substAll_cons]; simp only [VTy.subst]
    rw [substAll_tuple σ, VTys.subst_eq_map, List.map_map]
    rfl

theorem substAll_mu (y : String) : ∀ σ (t : VTy), ∃ σ', substAll σ (.mu y t) = .mu y (substAll σ' t)
  | [], t => ⟨[], rfl⟩
  | (x, u) :: σ, t => by
    rw [substAll_cons]
    by_cases h : x = y
    · have he : (VTy.mu y t).subst x u = .mu y t := by simp [VTy.subst, h]
      rw [he]; exact substAll_mu y σ t
    · have he : (VTy.mu y t).subst x u = .mu y (t.subst x u) := by simp [VTy.subst, h]
      rw [he]
      obtain ⟨σ', h'⟩ := substAll_mu y σ (t.subst x u)
      exact ⟨(x, u) :: σ', h'⟩

mutual
theorem inh_values : ∀ (t : VTy), t.inh = true → ∀ σ, ∃ v, ShapeS (substAll σ t) v
  | .tag n, _, σ => ⟨_, by rw [substAll_tag]; exact .tag⟩
  | .tuple ts, h, σ => by
    obtain ⟨vs, hv⟩ := inhs_values ts (by simpa [VTy.inh] using h) σ
    exact ⟨_, by rw [substAll_tuple]; exact .tuple hv⟩
  | .union a b, h, σ => by
    rw [substAll_union]
    simp only [VTy.inh, Bool.or_eq_true] at h
    rcases h with h | h
    · obtain ⟨v, hv⟩ := inh_values a h σ; exact ⟨v, .left hv⟩
    · obtain ⟨v, hv⟩ := inh_values b h σ; exact ⟨v, .right hv⟩
  | .bot_v, h, _ => by simp [VTy.inh] at h
  | .var _, h, _ => by simp [VTy.inh] at h
  | .mu y t, h, σ => by
    obtain ⟨σ', he⟩ := substAll_mu y σ t
    rw [he]
    obtain ⟨v, hv⟩ := inh_values t (by simpa [VTy.inh] using h) (σ' ++ [(y, .mu y (substAll σ' t))])
    rw [substAll_append] at hv
    exact ⟨_, .roll (y := y) (u := substAll σ' t) hv⟩
  | .thunk r, _, σ => by
    obtain ⟨r', he⟩ := substAll_thunk σ r
    exact ⟨.thunk (.ret (.tag "")), by rw [he]; exact .thunk⟩
  | .cap c, _, σ => ⟨.cap 0 "" "", by rw [substAll_cap]; exact .cap⟩
theorem inhs_values : ∀ (ts : List VTy), VTys.inh ts = true → ∀ σ, ∃ vs, ShapesS (ts.map (substAll σ)) vs
  | [], _, _ => ⟨[], .nil⟩
  | t :: ts, h, σ => by
    simp only [VTys.inh, Bool.and_eq_true] at h
    obtain ⟨v, hv⟩ := inh_values t h.1 σ
    obtain ⟨vs, hvs⟩ := inhs_values ts h.2 σ
    exact ⟨v :: vs, .cons hv hvs⟩
end

/-- `inh` decides whether a value type has values. -/
theorem inh_iff (t : VTy) : t.inh = true ↔ ∃ v, ShapeS t v :=
  ⟨fun h => inh_values t h [], fun ⟨_, h⟩ => shapeS_inh h⟩

/-! Matching a row of patterns against a row of values. -/

abbrev Rows := List (List Pat)

def MF (row : List Pat) (vs : List Val) : Prop := ∃ xs, MatchFields row vs xs

def Covered (rows : Rows) (vs : List Val) : Prop := ∃ row ∈ rows, MF row vs

theorem covered_nil : ¬ Covered [] vs := by rintro ⟨_, h, _⟩; cases h

theorem covered_cons : Covered (r :: rows) vs ↔ MF r vs ∨ Covered rows vs := by
  constructor
  · rintro ⟨row, hm, h⟩
    rcases List.mem_cons.mp hm with rfl | hm
    · exact .inl h
    · exact .inr ⟨row, hm, h⟩
  · rintro (h | ⟨row, hm, h⟩)
    · exact ⟨r, List.mem_cons_self, h⟩
    · exact ⟨row, List.mem_cons_of_mem _ hm, h⟩

theorem mf_nil_nil : MF [] [] := ⟨[], .nil⟩
theorem mf_nil_cons : ¬ MF [] (v :: vs) := by rintro ⟨_, h⟩; cases h
theorem mf_cons_nil : ¬ MF (p :: ps) [] := by rintro ⟨_, h⟩; cases h
theorem mf_nil_iff : MF row [] ↔ row = [] := by
  cases row
  · exact ⟨fun _ => rfl, fun _ => mf_nil_nil⟩
  · exact ⟨fun h => (mf_cons_nil h).elim, fun h => by cases h⟩

theorem mf_cons : MF (p :: ps) (v :: vs) ↔ (∃ x, Matches p v x) ∧ MF ps vs := by
  constructor
  · rintro ⟨_, h⟩; cases h with | cons h1 h2 => exact ⟨⟨_, h1⟩, _, h2⟩
  · rintro ⟨⟨x, h1⟩, ys, h2⟩; exact ⟨_, .cons h1 h2⟩

theorem mf_length : MatchFields ps vs xs → ps.length = vs.length
  | .nil => rfl
  | .cons _ h => by simp [mf_length h]

theorem mf_append : ∀ {ps qs : List Pat} {vs us : List Val}, ps.length = vs.length →
    (MF (ps ++ qs) (vs ++ us) ↔ MF ps vs ∧ MF qs us)
  | [], _, [], _, _ => by simp [mf_nil_nil]
  | [], _, _ :: _, _, h => by simp at h
  | _ :: _, _, [], _, h => by simp at h
  | p :: ps, qs, v :: vs, us, h => by
    simp only [List.cons_append, mf_cons]
    rw [mf_append (by simpa using h), and_assoc]

theorem mf_replicate : ∀ ws : List Val, MF (List.replicate ws.length .capture) ws
  | [] => mf_nil_nil
  | _ :: ws => mf_cons.mpr ⟨⟨_, .capture⟩, mf_replicate ws⟩

theorem matches_tag_tag : (∃ x, Matches (.tag m) (.tag n) x) ↔ m = n := by
  constructor
  · rintro ⟨_, h⟩; cases h; rfl
  · rintro rfl; exact ⟨_, .tag⟩

theorem matches_tuple_tuple : (∃ x, Matches (.tuple qs) (.tuple ws) x) ↔ MF qs ws := by
  constructor
  · rintro ⟨_, h⟩; cases h with | tuple h => exact ⟨_, h⟩
  · rintro ⟨_, h⟩; exact ⟨_, .tuple h⟩

theorem matches_capture : ∃ x, Matches .capture v x := ⟨_, .capture⟩

/-- Values that no tag or tuple pattern matches. -/
def Val.opaque (v : Val) : Prop := (∀ n, v ≠ .tag n) ∧ ∀ ws, v ≠ .tuple ws

theorem matches_opaque (hv : v.opaque) : (∃ x, Matches p v x) ↔ p = .capture := by
  constructor
  · rintro ⟨_, h⟩
    cases h with
    | tag => exact absurd rfl (hv.1 _)
    | capture => rfl
    | tuple _ => exact absurd rfl (hv.2 _)
  · rintro rfl; exact matches_capture

/-! Specializing a pattern matrix to the first column's constructor. -/

def specTag (n : String) : Rows → Rows
  | [] => []
  | row :: rows => match row with
    | .tag m :: ps => if m = n then ps :: specTag n rows else specTag n rows
    | .capture :: ps => ps :: specTag n rows
    | _ => specTag n rows

def specTuple (k : Nat) : Rows → Rows
  | [] => []
  | row :: rows => match row with
    | .tuple qs :: ps => if qs.length = k then (qs ++ ps) :: specTuple k rows else specTuple k rows
    | .capture :: ps => (List.replicate k .capture ++ ps) :: specTuple k rows
    | _ => specTuple k rows

def specOther : Rows → Rows
  | [] => []
  | row :: rows => match row with
    | .capture :: ps => ps :: specOther rows
    | _ => specOther rows

theorem covered_specTag (n : String) : ∀ (rows : Rows) vs,
    Covered (specTag n rows) vs ↔ Covered rows (.tag n :: vs)
  | [], vs => by simp only [specTag]; exact ⟨fun h => (covered_nil h).elim, fun h => (covered_nil h).elim⟩
  | row :: rows, vs => by
    have ih := covered_specTag n rows vs
    rw [covered_cons]
    rcases row with _ | ⟨p, ps⟩
    · simp only [specTag, ih, mf_nil_cons, false_or]
    · cases p with
      | tag m =>
        by_cases h : m = n
        · simp [specTag, h, covered_cons, ih, mf_cons, matches_tag_tag]
        · simp [specTag, h, ih, mf_cons, matches_tag_tag]
      | capture => simp [specTag, covered_cons, ih, mf_cons, matches_capture]
      | tuple qs =>
        simp only [specTag, ih, mf_cons]
        constructor
        · exact .inr
        · rintro (⟨⟨_, h⟩, _⟩ | h)
          · cases h
          · exact h

theorem covered_specTuple (ws : List Val) : ∀ (rows : Rows) vs,
    Covered (specTuple ws.length rows) (ws ++ vs) ↔ Covered rows (.tuple ws :: vs)
  | [], vs => by simp only [specTuple]; exact ⟨fun h => (covered_nil h).elim, fun h => (covered_nil h).elim⟩
  | row :: rows, vs => by
    have ih := covered_specTuple ws rows vs
    rw [covered_cons]
    rcases row with _ | ⟨p, ps⟩
    · simp only [specTuple, ih, mf_nil_cons, false_or]
    · cases p with
      | tuple qs =>
        by_cases h : qs.length = ws.length
        · simp only [specTuple, h, ite_true, covered_cons, ih, mf_cons, matches_tuple_tuple]
          rw [mf_append h]
        · simp only [specTuple, h, ite_false, ih, mf_cons, matches_tuple_tuple]
          constructor
          · exact .inr
          · rintro (⟨⟨_, hq⟩, _⟩ | h')
            · exact absurd (mf_length hq) h
            · exact h'
      | capture =>
        simp only [specTuple, covered_cons, ih, mf_cons]
        rw [mf_append (by simp)]
        simp [matches_capture, mf_replicate ws]
      | tag m =>
        simp only [specTuple, ih, mf_cons]
        constructor
        · exact .inr
        · rintro (⟨⟨_, hq⟩, _⟩ | h')
          · cases hq
          · exact h'

theorem covered_specOther (hv : v.opaque) : ∀ (rows : Rows) vs,
    Covered (specOther rows) vs ↔ Covered rows (v :: vs)
  | [], vs => by simp only [specOther]; exact ⟨fun h => (covered_nil h).elim, fun h => (covered_nil h).elim⟩
  | row :: rows, vs => by
    have ih := covered_specOther hv rows vs
    rw [covered_cons]
    rcases row with _ | ⟨p, ps⟩
    · simp only [specOther, ih, mf_nil_cons, false_or]
    · rw [mf_cons, matches_opaque hv]
      cases p with
      | capture => simp [specOther, covered_cons, ih]
      | tag m => simp [specOther, ih]
      | tuple qs => simp [specOther, ih]

/-! The coverage check. -/

def tysSize (tys : List VTy) : Nat := (tys.map VTy.size).sum

theorem tysSize_lt : ∀ us : List VTy, tysSize us < VTys.size us
  | [] => by simp [tysSize, VTys.size]
  | u :: us => by have := tysSize_lt us; simp only [tysSize, List.map_cons, List.sum_cons, VTys.size] at *; omega

def covers : Rows → List VTy → Bool
  | rows, [] => rows.any (·.isEmpty)
  | rows, t :: rest => match t with
    | .bot_v | .var _ => true
    | .union a b => covers rows (a :: rest) && covers rows (b :: rest)
    | .tag n => covers (specTag n rows) rest
    | .tuple us => covers (specTuple us.length rows) (us ++ rest)
    | .mu _ _ | .thunk _ | .cap _ => !t.inh || covers (specOther rows) rest
  termination_by _ tys => tysSize tys
  decreasing_by
    all_goals simp only [tysSize, List.map_cons, List.sum_cons, List.map_append, List.sum_append, VTy.size]
    all_goals first
      | omega
      | (have := tysSize_lt us; simp only [tysSize] at this; omega)

theorem shapesS_nil_iff : ShapesS [] vs ↔ vs = [] :=
  ⟨fun h => by cases h; rfl, fun h => h ▸ .nil⟩

theorem shapesS_cons_iff : ShapesS (t :: ts) ws ↔ ∃ v vs, ws = v :: vs ∧ ShapeS t v ∧ ShapesS ts vs :=
  ⟨fun h => by cases h with | cons h1 h2 => exact ⟨_, _, rfl, h1, h2⟩,
   fun ⟨_, _, he, h1, h2⟩ => he ▸ .cons h1 h2⟩

theorem shapesS_length : ShapesS ts vs → ts.length = vs.length
  | .nil => rfl
  | .cons _ h => by simp [shapesS_length h]

theorem shapesS_append : ∀ {us ts : List VTy} {zs : List Val},
    ShapesS (us ++ ts) zs ↔ ∃ ws vs, zs = ws ++ vs ∧ ShapesS us ws ∧ ShapesS ts vs
  | [], ts, zs => ⟨fun h => ⟨[], zs, rfl, .nil, h⟩, fun ⟨ws, vs, he, h1, h2⟩ => by
      cases h1; simpa [he] using h2⟩
  | u :: us, ts, zs => by
    simp only [List.cons_append, shapesS_cons_iff, shapesS_append]
    constructor
    · rintro ⟨v, _, rfl, hv, ws, vs, rfl, h1, h2⟩
      exact ⟨v :: ws, vs, rfl, ⟨v, ws, rfl, hv, h1⟩, h2⟩
    · rintro ⟨_, vs, rfl, ⟨v, ws, rfl, hv, h1⟩, h2⟩
      exact ⟨v, ws ++ vs, rfl, hv, ws, vs, rfl, h1, h2⟩

theorem opaque_of_shape (ht : ∀ n, t ≠ .tag n) (ht' : ∀ us, t ≠ .tuple us) (hu : ∀ a b, t ≠ .union a b)
    (h : ShapeS t v) : v.opaque := by
  cases h with
  | tag => exact absurd rfl (ht _)
  | tuple _ => exact absurd rfl (ht' _)
  | left _ => exact absurd rfl (hu _ _)
  | right _ => exact absurd rfl (hu _ _)
  | thunk => exact ⟨(fun _ h => by cases h), (fun _ h => by cases h)⟩
  | cap => exact ⟨(fun _ h => by cases h), (fun _ h => by cases h)⟩
  | roll _ => exact ⟨(fun _ h => by cases h), (fun _ h => by cases h)⟩

theorem covers_nil_iff (rows : Rows) :
    covers rows [] = true ↔ ∀ vs, ShapesS [] vs → Covered rows vs := by
  simp only [covers, List.any_eq_true, shapesS_nil_iff, forall_eq]
  constructor
  · rintro ⟨row, hm, he⟩
    cases row with
    | nil => exact ⟨[], hm, mf_nil_nil⟩
    | cons _ _ => simp at he
  · rintro ⟨row, hm, h⟩
    rw [mf_nil_iff] at h; subst h
    exact ⟨[], hm, rfl⟩

/-- `covers` holds exactly when every row of values of the given types is matched. -/
theorem covers_iff : ∀ n (rows : Rows) (tys : List VTy), tysSize tys ≤ n →
    (covers rows tys = true ↔ ∀ vs, ShapesS tys vs → Covered rows vs) := by
  intro n
  induction n with
  | zero =>
    intro rows tys hn
    cases tys with
    | nil => exact covers_nil_iff rows
    | cons t _ =>
      have := VTy.size_pos t
      simp only [tysSize, List.map_cons, List.sum_cons] at hn; omega
  | succ n ih =>
    intro rows tys hn
    cases tys with
    | nil =>
      exact covers_nil_iff rows
    | cons t rest =>
      have hrest : tysSize rest ≤ n := by
        have := VTy.size_pos t; simp only [tysSize, List.map_cons, List.sum_cons] at hn ⊢; omega
      have none : ∀ (hv : ∀ v, ¬ ShapeS t v), ∀ vs, ShapesS (t :: rest) vs → Covered rows vs := by
        intro hv vs h; obtain ⟨v, _, rfl, h1, _⟩ := shapesS_cons_iff.mp h; exact (hv v h1).elim
      have opaqueCase (ht : ∀ n, t ≠ .tag n) (ht' : ∀ us, t ≠ .tuple us) (hu : ∀ a b, t ≠ .union a b)
          (hc : covers rows (t :: rest) = (!t.inh || covers (specOther rows) rest)) :
          covers rows (t :: rest) = true ↔ ∀ vs, ShapesS (t :: rest) vs → Covered rows vs := by
        rw [hc, Bool.or_eq_true, Bool.not_eq_true']
        cases hi : t.inh with
        | false =>
          simp only [true_or, true_iff]
          exact none fun v h => by have := shapeS_inh h; rw [hi] at this; cases this
        | true =>
          obtain ⟨v0, hv0⟩ := (inh_iff t).mp hi
          have hop : ∀ v, ShapeS t v → v.opaque := fun v h => opaque_of_shape ht ht' hu h
          rw [show (true = false ∨ _) ↔ _ from or_iff_right (by decide)]
          rw [ih _ rest hrest]
          constructor
          · intro h vs h'
            obtain ⟨v, vs, rfl, hv, hr⟩ := shapesS_cons_iff.mp h'
            exact (covered_specOther (hop v hv) rows vs).mp (h vs hr)
          · intro h vs hr
            exact (covered_specOther (hop v0 hv0) rows vs).mpr (h _ (.cons hv0 hr))
      cases t with
      | bot_v => simp only [covers, true_iff]; exact none fun v h => by cases h
      | var _ => simp only [covers, true_iff]; exact none fun v h => by cases h
      | union a b =>
        simp only [tysSize, List.map_cons, List.sum_cons, VTy.size] at hn
        simp only [covers, Bool.and_eq_true]
        rw [ih rows (a :: rest) (by simp only [tysSize, List.map_cons, List.sum_cons]; omega),
          ih rows (b :: rest) (by simp only [tysSize, List.map_cons, List.sum_cons]; omega)]
        constructor
        · rintro ⟨h1, h2⟩ vs h
          obtain ⟨v, vs, rfl, hv, hr⟩ := shapesS_cons_iff.mp h
          cases hv with
          | left hv => exact h1 _ (.cons hv hr)
          | right hv => exact h2 _ (.cons hv hr)
        · intro h
          exact ⟨fun vs h' => by
              obtain ⟨v, vs, rfl, hv, hr⟩ := shapesS_cons_iff.mp h'; exact h _ (.cons (.left hv) hr),
            fun vs h' => by
              obtain ⟨v, vs, rfl, hv, hr⟩ := shapesS_cons_iff.mp h'; exact h _ (.cons (.right hv) hr)⟩
      | tag m =>
        simp only [covers]
        rw [ih _ rest hrest]
        constructor
        · intro h vs h'
          obtain ⟨v, vs, rfl, hv, hr⟩ := shapesS_cons_iff.mp h'
          cases hv
          exact (covered_specTag m rows vs).mp (h vs hr)
        · intro h vs hr
          exact (covered_specTag m rows vs).mpr (h _ (.cons .tag hr))
      | tuple us =>
        simp only [tysSize, List.map_cons, List.sum_cons, VTy.size] at hn
        have := tysSize_lt us
        simp only [covers]
        rw [ih _ (us ++ rest) (by simp only [tysSize, List.map_append, List.sum_append] at this ⊢; omega)]
        constructor
        · intro h zs h'
          obtain ⟨v, vs, rfl, hv, hr⟩ := shapesS_cons_iff.mp h'
          cases hv with
          | tuple hw =>
            rename_i ws
            have hl := shapesS_length hw
            rw [← covered_specTuple ws, ← hl]
            exact h _ (shapesS_append.mpr ⟨_, _, rfl, hw, hr⟩)
        · intro h zs h'
          obtain ⟨ws, vs, rfl, hw, hr⟩ := shapesS_append.mp h'
          rw [shapesS_length hw, covered_specTuple ws]
          exact h _ (.cons (.tuple hw) hr)
      | mu x u => exact opaqueCase (fun _ h => by cases h) (fun _ h => by cases h) (fun _ _ h => by cases h) (by rw [covers])
      | thunk r => exact opaqueCase (fun _ h => by cases h) (fun _ h => by cases h) (fun _ _ h => by cases h) (by rw [covers])
      | cap c => exact opaqueCase (fun _ h => by cases h) (fun _ h => by cases h) (fun _ _ h => by cases h) (by rw [covers])

/-- The coverage check decides `Exhaustive`. -/
theorem exhaustive_iff (t : VTy) (bs : List (Pat × Comp)) :
    Exhaustive t bs ↔ covers (bs.map fun pb => [pb.1]) [t] = true := by
  rw [covers_iff _ _ _ (Nat.le_refl _)]
  constructor
  · intro h vs hs
    obtain ⟨v, _, rfl, hv, hr⟩ := shapesS_cons_iff.mp hs
    cases hr
    obtain ⟨p, b, xs, hm, hp⟩ := h v (shapeS_shape hv)
    exact ⟨[p], List.mem_map.mpr ⟨(p, b), hm, rfl⟩, xs ++ [], .cons hp .nil⟩
  · intro h v hv
    obtain ⟨row, hm, hmf⟩ := h [v] (.cons (shape_shapeS hv) .nil)
    obtain ⟨⟨p, b⟩, hpb, rfl⟩ := List.mem_map.mp hm
    obtain ⟨⟨x, hx⟩, _⟩ := mf_cons.mp hmf
    exact ⟨p, b, x, hpb, hx⟩

instance (t : VTy) (bs : List (Pat × Comp)) : Decidable (Exhaustive t bs) :=
  decidable_of_iff _ (exhaustive_iff t bs).symm

end Lumo.Soundness.Unified
