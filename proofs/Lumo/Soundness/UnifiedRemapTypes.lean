import Lumo.Soundness.UnifiedSubstTyping

set_option linter.unusedSimpArgs false

/-! Maps on resources: capability references through `g`, abort boundaries through `f`.
Swapping two boundary labels and specializing capability parameters are both instances. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

def Resource.remap (g : CapRef → CapRef) (f : Nat → Nat) : Resource → Resource
  | .capability c => .capability (g c)
  | .abort l => .abort (f l)
  | .call k => .call k

def Scope.remap (g : CapRef → CapRef) (f : Nat → Nat) (s : Scope) : Scope := s.map (Resource.remap g f)

mutual
def VTy.remap (g : CapRef → CapRef) : VTy → VTy
  | .tag t => .tag t
  | .tuple ts => .tuple (VTys.remap g ts)
  | .union a b => .union (a.remap g) (b.remap g)
  | .bot_v => .bot_v
  | .var x => .var x
  | .mu x t => .mu x (t.remap g)
  | .thunk r => .thunk (r.remap g)
  | .cap c => .cap (g c)
def VTys.remap (g : CapRef → CapRef) : List VTy → List VTy
  | [] => []
  | t :: ts => t.remap g :: VTys.remap g ts
def CTy.remap (g : CapRef → CapRef) : CTy → CTy
  | .ret t => .ret (t.remap g)
  | .fn es vs cs r => .fn (es.map g) (VTys.remap g vs) (CTys.remap g cs) (r.remap g)
  | .bundle fs => .bundle (TypeFields.remap g fs)
  | .handler r caps => .handler (r.remap g) caps
  | .bot_c => .bot_c
def CTys.remap (g : CapRef → CapRef) : List CTy → List CTy
  | [] => []
  | r :: rs => r.remap g :: CTys.remap g rs
def TypeFields.remap (g : CapRef → CapRef) : List (String × CTy) → List (String × CTy)
  | [] => []
  | (t, r) :: fs => (t, r.remap g) :: TypeFields.remap g fs
end

/- A capability value follows its reference: its boundary moves with `g`, independently of
how abort boundaries move. -/
def capLabel (g : CapRef → CapRef) (k : Nat) (a c : String) : Nat :=
  match g (.local k a c) with
  | .local k' _ _ => k'
  | .parameter _ _ => k

mutual
def Val.remap (g : CapRef → CapRef) (f : Nat → Nat) : Val → Val
  | .var i => .var i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.remap g f vs)
  | .thunk b => .thunk (b.remap g f)
  | .roll x t w => .roll x (t.remap g) (w.remap g f)
  | .unroll w => .unroll (w.remap g f)
  | .cap k n t => .cap (capLabel g k n t) n t
def Vals.remap (g : CapRef → CapRef) (f : Nat → Nat) : List Val → List Val
  | [] => []
  | w :: ws => w.remap g f :: Vals.remap g f ws
def Comp.remap (g : CapRef → CapRef) (f : Nat → Nat) : Comp → Comp
  | .var i => .var i
  | .ret w => .ret (w.remap g f)
  | .letE b d => .letE (b.remap g f) (d.remap g f)
  | .force w => .force (w.remap g f)
  | .fn es ts rs b => .fn (es.map g) (VTys.remap g ts) (CTys.remap g rs) (b.remap g f)
  | .app h ws ds => .app (h.remap g f) (Vals.remap g f ws) (Comps.remap g f ds)
  | .global n gs => .global n (Vals.remap g f gs)
  | .bundle fs => .bundle (Fields.remap g f fs)
  | .bundleApp b t => .bundleApp (b.remap g f) t
  | .matchE w bs => .matchE (w.remap g f) (Cases.remap g f bs)
  | .dup w b => .dup (w.remap g f) (b.remap g f)
  | .drop w => .drop (w.remap g f)
  | .handler r cs => .handler (r.remap g) (Clauses.remap g f cs)
  | .withE k => .withE (k.remap g f)
  | .perform w op ws => .perform (w.remap g f) op (Vals.remap g f ws)
  | .abort w => .abort (w.remap g f)
  | .abortAt k w => .abortAt (f k) (w.remap g f)
  | .frame k ns cs b => .frame (f k) ns (Clauses.remap g f cs) (b.remap g f)
def Comps.remap (g : CapRef → CapRef) (f : Nat → Nat) : List Comp → List Comp
  | [] => []
  | b :: bs => b.remap g f :: Comps.remap g f bs
def Fields.remap (g : CapRef → CapRef) (f : Nat → Nat) : List (String × Comp) → List (String × Comp)
  | [] => []
  | (t, b) :: fs => (t, b.remap g f) :: Fields.remap g f fs
def Cases.remap (g : CapRef → CapRef) (f : Nat → Nat) : List (Pat × Comp) → List (Pat × Comp)
  | [] => []
  | (p, b) :: bs => (p, b.remap g f) :: Cases.remap g f bs
def Clauses.remap (g : CapRef → CapRef) (f : Nat → Nat) : List Clause → List Clause
  | [] => []
  | .mk n op ts b :: cs => .mk n op (VTys.remap g ts) (b.remap g f) :: Clauses.remap g f cs
def Block.remap (g : CapRef → CapRef) (f : Nat → Nat) : Block → Block
  | .body b => .body (b.remap g f)
  | .bind ns h k => .bind ns (h.remap g f) (k.remap g f)
end

def AbortEnv.remap (g : CapRef → CapRef) (f : Nat → Nat) (A : AbortEnv) : AbortEnv :=
  A.map fun e => (f e.1, e.2.1.remap g, Scope.remap g f e.2.2)

def ComputationContext.remap (g : CapRef → CapRef) (f : Nat → Nat) (Δ : ComputationContext) :
    ComputationContext :=
  Δ.map fun e => (Scope.remap g f e.1, e.2.remap g)

def ValueContext.remap (g : CapRef → CapRef) (f : Nat → Nat) (Γ : ValueContext) : ValueContext :=
  Γ.map fun e => (e.1.remap g, Scope.remap g f e.2)

/- The conditions a resource map needs for typing to follow it. Capability boundaries move
by `cl` and abort boundaries by `f`; each fresh boundary of the image comes from a fresh
boundary of the source. -/
structure RemapOK (g : CapRef → CapRef) (cl f : Nat → Nat) : Prop where
  loc : ∀ l a c, g (.local l a c) = .local (cl l) a c
  inj : ∀ a b, f a = f b → a = b
  chooseAbort : ∀ L : List Nat, ∃ L' : List Nat, ∀ l, l ∉ L' → ∀ s : Scope,
    l ∉ Scope.labels (Scope.remap g f s) → ∃ l0, f l0 = l ∧ l0 ∉ L ∧ l0 ∉ Scope.labels s
  chooseCap : ∀ L : List Nat, ∃ L' : List Nat, ∀ l, l ∉ L' → ∀ s : Scope,
    l ∉ Scope.labels (Scope.remap g f s) → ∃ l0, cl l0 = l ∧ l0 ∉ L ∧ l0 ∉ Scope.labels s

theorem RemapOK.capLabel_eq (hg : RemapOK g cl f) (k : Nat) (a c : String) : capLabel g k a c = cl k := by
  simp [capLabel, hg.loc]

/- When capability and abort boundaries move together, labels move with them. -/
theorem labels_remap_same (loc : ∀ l a c, g (.local l a c) = .local (f l) a c) {s : Scope} {l : Nat}
    (h : l ∈ Scope.labels s) : f l ∈ Scope.labels (Scope.remap g f s) := by
  obtain ⟨r, hr, hl⟩ := List.mem_flatMap.mp h
  refine List.mem_flatMap.mpr ⟨_, List.mem_map_of_mem hr, ?_⟩
  cases r with
  | capability c =>
    cases c with
    | parameter => simp [Resource.labels, Effects.CapRef.labels] at hl
    | «local» k a c =>
      simp [Resource.labels, Effects.CapRef.labels] at hl; subst hl
      simp [Resource.remap, loc, Resource.labels, Effects.CapRef.labels]
  | abort k => simp [Resource.labels] at hl; subst hl; simp [Resource.remap, Resource.labels]
  | call k => simp [Resource.labels] at hl

theorem RemapOK.same (loc : ∀ l a c, g (.local l a c) = .local (f l) a c) (inj : ∀ a b, f a = f b → a = b)
    (fresh : ∀ L : List Nat, ∃ L' : List Nat, ∀ l, l ∉ L' → ∃ l0, f l0 = l ∧ l0 ∉ L) : RemapOK g f f where
  loc := loc
  inj := inj
  chooseAbort := fun L => let ⟨L', h⟩ := fresh L
    ⟨L', fun l hl s hs => let ⟨l0, he, hl0⟩ := h l hl
      ⟨l0, he, hl0, fun hm => hs (he ▸ labels_remap_same loc hm)⟩⟩
  chooseCap := fun L => let ⟨L', h⟩ := fresh L
    ⟨L', fun l hl s hs => let ⟨l0, he, hl0⟩ := h l hl
      ⟨l0, he, hl0, fun hm => hs (he ▸ labels_remap_same loc hm)⟩⟩

/- The map keeps the capability name of each reference in scope. -/
def CapOK (g : CapRef → CapRef) (s : Scope) : Prop := ∀ c, Resource.capability c ∈ s → (g c).cap = c.cap

theorem VTys.remap_eq_map (g : CapRef → CapRef) (ts : List VTy) :
    VTys.remap g ts = ts.map (VTy.remap g) := by
  induction ts with
  | nil => rfl
  | cons t ts ih => simp [VTys.remap, ih]

theorem CTys.remap_eq_map (g : CapRef → CapRef) (rs : List CTy) :
    CTys.remap g rs = rs.map (CTy.remap g) := by
  induction rs with
  | nil => rfl
  | cons r rs ih => simp [CTys.remap, ih]

theorem TypeFields.remap_eq_map (g : CapRef → CapRef) (fs : List (String × CTy)) :
    TypeFields.remap g fs = fs.map (fun e => (e.1, e.2.remap g)) := by
  induction fs with
  | nil => rfl
  | cons e fs ih => obtain ⟨t, r⟩ := e; simp [TypeFields.remap, ih]

theorem Scope.remap_append (g : CapRef → CapRef) (f : Nat → Nat) (a b : Scope) :
    Scope.remap g f (a ++ b) = Scope.remap g f a ++ Scope.remap g f b := List.map_append

theorem Scope.remap_shift (g : CapRef → CapRef) (f : Nat → Nat) (s : Scope) :
    Scope.remap g f (Scope.shift s) = Scope.shift (Scope.remap g f s) := by
  simp only [Scope.remap, Scope.shift, List.map_map]
  congr 1; funext r; cases r <;> rfl

theorem Scope.mem_remap {g : CapRef → CapRef} {f : Nat → Nat} {s : Scope} {r : Resource} (h : r ∈ s) :
    Resource.remap g f r ∈ Scope.remap g f s := List.mem_map_of_mem h

theorem Included.remap {g : CapRef → CapRef} {f : Nat → Nat} {a b : Scope} (h : Included a b) :
    Included (Scope.remap g f a) (Scope.remap g f b) := by
  intro x hx
  obtain ⟨r, hr, rfl⟩ := List.mem_map.mp hx
  exact List.mem_map_of_mem (h r hr)

theorem Included.map' {α β : Type} (g : α → β) {a b : List α} (h : Included a b) :
    Included (a.map g) (b.map g) := by
  intro x hx
  obtain ⟨r, hr, rfl⟩ := List.mem_map.mp hx
  exact List.mem_map_of_mem (h r hr)

mutual
theorem VTy.remap_subst (g : CapRef → CapRef) (x : String) (u : VTy) : ∀ t : VTy,
    (t.subst x u).remap g = (t.remap g).subst x (u.remap g)
  | .tag _ | .bot_v | .cap _ => rfl
  | .var y => by by_cases h : x = y <;> simp [VTy.subst, VTy.remap, h]
  | .tuple ts => by simp only [VTy.subst, VTy.remap, VTys.remap_subst g x u ts]
  | .union a b => by
    simp only [VTy.subst, VTy.remap, VTy.remap_subst g x u a, VTy.remap_subst g x u b]
  | .mu y t => by
    by_cases h : x = y
    · simp [VTy.subst, VTy.remap, h]
    · simp [VTy.subst, VTy.remap, h, VTy.remap_subst g x u t]
  | .thunk r => by simp only [VTy.subst, VTy.remap, CTy.remap_subst g x u r]
theorem VTys.remap_subst (g : CapRef → CapRef) (x : String) (u : VTy) : ∀ ts : List VTy,
    VTys.remap g (VTys.subst x u ts) = VTys.subst x (u.remap g) (VTys.remap g ts)
  | [] => rfl
  | t :: ts => by
    simp only [VTys.subst, VTys.remap, VTy.remap_subst g x u t, VTys.remap_subst g x u ts]
theorem CTy.remap_subst (g : CapRef → CapRef) (x : String) (u : VTy) : ∀ r : CTy,
    (r.subst x u).remap g = (r.remap g).subst x (u.remap g)
  | .ret t => by simp only [CTy.subst, CTy.remap, VTy.remap_subst g x u t]
  | .fn es vs cs r => by
    simp only [CTy.subst, CTy.remap, VTys.remap_subst g x u vs,
      CTys.remap_subst g x u cs, CTy.remap_subst g x u r]
  | .bundle fs => by simp only [CTy.subst, CTy.remap, TypeFields.remap_subst g x u fs]
  | .handler r caps => by simp only [CTy.subst, CTy.remap, VTy.remap_subst g x u r]
  | .bot_c => rfl
theorem CTys.remap_subst (g : CapRef → CapRef) (x : String) (u : VTy) : ∀ rs : List CTy,
    CTys.remap g (CTys.subst x u rs) = CTys.subst x (u.remap g) (CTys.remap g rs)
  | [] => rfl
  | r :: rs => by
    simp only [CTys.subst, CTys.remap, CTy.remap_subst g x u r, CTys.remap_subst g x u rs]
theorem TypeFields.remap_subst (g : CapRef → CapRef) (x : String) (u : VTy) :
    ∀ fs : List (String × CTy), TypeFields.remap g (TypeFields.subst x u fs) =
      TypeFields.subst x (u.remap g) (TypeFields.remap g fs)
  | [] => rfl
  | (t, r) :: fs => by
    simp only [TypeFields.subst, TypeFields.remap, CTy.remap_subst g x u r,
      TypeFields.remap_subst g x u fs]
end

theorem CTy.effects_remap (g : CapRef → CapRef) (r : CTy) :
    (r.remap g).effects = r.effects.map g := by
  cases r <;> simp [CTy.remap, CTy.effects]

theorem VTy.field_remap (g : CapRef → CapRef) : ∀ (t : VTy) (i : Nat),
    (t.remap g).field i = (t.field i).remap g
  | .tuple ts, i => by
    simp only [VTy.remap, VTy.field, VTys.remap_eq_map, List.getElem?_map]
    cases ts[i]? <;> rfl
  | .union a b, i => by simp only [VTy.remap, VTy.field, VTy.field_remap g a i, VTy.field_remap g b i]
  | .tag _, _ | .bot_v, _ | .var _, _ | .mu _ _, _ | .thunk _, _ | .cap _, _ => rfl

mutual
theorem patternBindings_remap (g : CapRef → CapRef) : ∀ (p : Pat) (t : VTy),
    patternBindings p (t.remap g) = (patternBindings p t).map (VTy.remap g)
  | .tag _, _ => rfl
  | .capture, _ => rfl
  | .tuple ps, t => by simp only [patternBindings]; exact patternFields_remap g ps t 0
theorem patternFields_remap (g : CapRef → CapRef) : ∀ (ps : List Pat) (t : VTy) (i : Nat),
    patternFields ps (t.remap g) i = (patternFields ps t i).map (VTy.remap g)
  | [], _, _ => rfl
  | p :: ps, t, i => by
    simp only [patternFields, VTy.field_remap, patternBindings_remap g p, patternFields_remap g ps t (i + 1),
      List.map_append]
end

theorem map_fixed' {α : Type} {h : α → α} {xs : List α} (hx : ∀ x ∈ xs, h x = x) : xs.map h = xs := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    simp only [List.map_cons, hx x List.mem_cons_self, ih (fun y hy => hx y (List.mem_cons_of_mem _ hy))]

/- Resources a well-formed type mentions come from its scope. -/
section
variable (g : CapRef → CapRef) (f : Nat → Nat)
mutual
theorem VWF.remap_fixed : VWF s B t → (∀ r ∈ s, Resource.remap g f r = r) → t.remap g = t
  | .tag, _ | .bot_v, _ | .var _, _ => rfl
  | .tuple h, hs => by simp only [VTy.remap, VWFs.remap_fixed h hs]
  | .union ha hb, hs => by simp only [VTy.remap, VWF.remap_fixed ha hs, VWF.remap_fixed hb hs]
  | .mu h, hs => by simp only [VTy.remap, VWF.remap_fixed h hs]
  | .thunk hr, hs => by simp only [VTy.remap, CWF.remap_fixed hr hs]
  | .cap hm, hs => by
    have := hs _ hm
    simp only [Resource.remap, Resource.capability.injEq] at this
    simp only [VTy.remap, this]
theorem VWFs.remap_fixed : VWFs s B ts → (∀ r ∈ s, Resource.remap g f r = r) → VTys.remap g ts = ts
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [VTys.remap, VWF.remap_fixed h hr, VWFs.remap_fixed hs hr]
theorem CWF.remap_fixed : CWF s B r → (∀ r ∈ s, Resource.remap g f r = r) → r.remap g = r
  | .ret h, hs => by simp only [CTy.remap, VWF.remap_fixed h hs]
  | .fn he hv hc hr, hs => by
    simp only [CTy.remap, VWFs.remap_fixed hv hs, CWFs.remap_fixed hc hs, CWF.remap_fixed hr hs]
    congr 1
    refine map_fixed' fun c hc => ?_
    have := hs _ (he c hc)
    simpa only [Resource.remap, Resource.capability.injEq] using this
  | .bundle h _, hs => by simp only [CTy.remap, TypeFieldsWF.remap_fixed h hs]
  | .handler h, hs => by simp only [CTy.remap, VWF.remap_fixed h hs]
  | .bot_c, _ => rfl
theorem CWFs.remap_fixed : CWFs s B rs → (∀ r ∈ s, Resource.remap g f r = r) → CTys.remap g rs = rs
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [CTys.remap, CWF.remap_fixed h hr, CWFs.remap_fixed hs hr]
theorem TypeFieldsWF.remap_fixed : TypeFieldsWF s B fs → (∀ r ∈ s, Resource.remap g f r = r) →
    TypeFields.remap g fs = fs
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [TypeFields.remap, CWF.remap_fixed h hr, TypeFieldsWF.remap_fixed hs hr]
end

theorem VTy.remap_closed (h : VWF [] [] t) : t.remap g = t :=
  VWF.remap_fixed g id h (fun _ h => (List.not_mem_nil h).elim)

theorem VTys.remap_closed (h : VWFs [] [] ts) : VTys.remap g ts = ts :=
  VWFs.remap_fixed g id h (fun _ h => (List.not_mem_nil h).elim)

mutual
theorem VWF.remap : VWF s B t → VWF (Scope.remap g f s) B (t.remap g)
  | .tag => .tag
  | .tuple h => .tuple (VWFs.remap h)
  | .union ha hb => .union (VWF.remap ha) (VWF.remap hb)
  | .bot_v => .bot_v
  | .var hx => .var hx
  | .mu h => .mu (VWF.remap h)
  | .thunk hr => .thunk (CWF.remap hr)
  | .cap hm => .cap (Scope.mem_remap (r := .capability _) hm)
theorem VWFs.remap : VWFs s B ts → VWFs (Scope.remap g f s) B (VTys.remap g ts)
  | .nil => .nil
  | .cons h hs => .cons (VWF.remap h) (VWFs.remap hs)
theorem CWF.remap : CWF s B r → CWF (Scope.remap g f s) B (r.remap g)
  | .ret h => .ret (VWF.remap h)
  | @CWF.fn _ es _ _ _ _ he hv hc hr => by
    refine .fn ?_ (VWFs.remap hv) (CWFs.remap hc) (CWF.remap hr)
    intro c hc
    obtain ⟨c0, hc0, rfl⟩ := List.mem_map.mp hc
    exact Scope.mem_remap (r := .capability c0) (he c0 hc0)
  | .bundle h hn => by
    refine .bundle (TypeFieldsWF.remap h) ?_
    rw [TypeFields.remap_eq_map, List.map_map]; exact hn
  | .handler h => .handler (VWF.remap h)
  | .bot_c => .bot_c
theorem CWFs.remap : CWFs s B rs → CWFs (Scope.remap g f s) B (CTys.remap g rs)
  | .nil => .nil
  | .cons h hs => .cons (CWF.remap h) (CWFs.remap hs)
theorem TypeFieldsWF.remap : TypeFieldsWF s B fs → TypeFieldsWF (Scope.remap g f s) B (TypeFields.remap g fs)
  | .nil => .nil
  | .cons h hs => .cons (CWF.remap h) (TypeFieldsWF.remap hs)
end

mutual
theorem SubV.remap : SubV a b → SubV (a.remap g) (b.remap g)
  | .refl => .refl
  | .trans ha hb => .trans (SubV.remap ha) (SubV.remap hb)
  | .bot_v => .bot_v
  | .unionLeft => .unionLeft
  | .unionRight => .unionRight
  | .unionElim ha hb => .unionElim (SubV.remap ha) (SubV.remap hb)
  | .tuple h => .tuple (SubVs.remap h)
  | .thunk h => .thunk (SubC.remap h)
theorem SubC.remap : SubC a b → SubC (a.remap g) (b.remap g)
  | .refl => .refl
  | .trans ha hb => .trans (SubC.remap ha) (SubC.remap hb)
  | .ret h => .ret (SubV.remap h)
  | .fn he hv hc hr => .fn (Included.map' g he) (SubVs.remap hv) (SubCs.remap hc) (SubC.remap hr)
  | .bundle h => .bundle (SubFields.remap h)
  | .handler h => .handler h
  | .bot_c => .bot_c
theorem SubVs.remap : SubVs a b → SubVs (VTys.remap g a) (VTys.remap g b)
  | .nil => .nil
  | .cons h hs => .cons (SubV.remap h) (SubVs.remap hs)
theorem SubCs.remap : SubCs a b → SubCs (CTys.remap g a) (CTys.remap g b)
  | .nil => .nil
  | .cons h hs => .cons (SubC.remap h) (SubCs.remap hs)
theorem SubFields.remap : SubFields a b → SubFields (TypeFields.remap g a) (TypeFields.remap g b)
  | .nil => .nil
  | .cons h hs => .cons (SubC.remap h) (SubFields.remap hs)
end

theorem shapeS_remap (h : ShapeS u v) : ∀ t, u = t.remap g → ShapeS t v := by
  induction h using ShapeS.rec
    (motive_2 := fun us vs _ => ∀ ts, us = VTys.remap g ts → ShapesS ts vs)
  case tag => intro t ht; cases t <;> simp [VTy.remap] at ht; subst ht; exact .tag
  case tuple ih =>
    intro t ht; cases t <;> simp [VTy.remap] at ht; exact .tuple (ih _ ht)
  case left ih =>
    intro t ht; cases t <;> simp [VTy.remap] at ht; exact .left (ih _ ht.1)
  case right ih =>
    intro t ht; cases t <;> simp [VTy.remap] at ht; exact .right (ih _ ht.2)
  case thunk => intro t ht; cases t <;> simp [VTy.remap] at ht; exact .thunk
  case cap => intro t ht; cases t <;> simp [VTy.remap] at ht; exact .cap
  case roll x body w hh ih =>
    intro t ht
    cases t <;> simp [VTy.remap] at ht
    obtain ⟨rfl, rfl⟩ := ht
    refine .roll (ih _ ?_)
    rw [VTy.remap_subst]; rfl
  case nil ts hts => cases ts <;> simp [VTys.remap] at hts; exact .nil
  case cons ihh iht ts hts =>
    cases ts <;> simp [VTys.remap] at hts
    exact .cons (ihh _ hts.1) (iht _ hts.2)

theorem shape_remap (h : Shape (t.remap g) v) : Shape t v :=
  shapeS_shape (shapeS_remap g (shape_shapeS h) t rfl)
end

end Lumo.Soundness.Unified
