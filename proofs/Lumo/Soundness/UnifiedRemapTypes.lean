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
def VTy.remap (g : CapRef → CapRef) (f : Nat → Nat) : VTy → VTy
  | .tag t => .tag t
  | .tuple ts => .tuple (VTys.remap g f ts)
  | .union a b => .union (a.remap g f) (b.remap g f)
  | .never => .never
  | .var x => .var x
  | .mu x t => .mu x (t.remap g f)
  | .thunk s r => .thunk (Scope.remap g f s) (r.remap g f)
  | .cap c => .cap (g c)
def VTys.remap (g : CapRef → CapRef) (f : Nat → Nat) : List VTy → List VTy
  | [] => []
  | t :: ts => t.remap g f :: VTys.remap g f ts
def CTy.remap (g : CapRef → CapRef) (f : Nat → Nat) : CTy → CTy
  | .ret t => .ret (t.remap g f)
  | .fn es vs cs r => .fn (es.map g) (VTys.remap g f vs) (CTys.remap g f cs) (r.remap g f)
  | .bundle fs => .bundle (TypeFields.remap g f fs)
  | .handler r caps => .handler (r.remap g f) caps
def CTys.remap (g : CapRef → CapRef) (f : Nat → Nat) : List CTy → List CTy
  | [] => []
  | r :: rs => r.remap g f :: CTys.remap g f rs
def TypeFields.remap (g : CapRef → CapRef) (f : Nat → Nat) : List (String × CTy) → List (String × CTy)
  | [] => []
  | (t, r) :: fs => (t, r.remap g f) :: TypeFields.remap g f fs
end

mutual
def Val.remap (g : CapRef → CapRef) (f : Nat → Nat) : Val → Val
  | .var i => .var i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.remap g f vs)
  | .thunk b => .thunk (b.remap g f)
  | .roll w => .roll (w.remap g f)
  | .unroll w => .unroll (w.remap g f)
  | .cap k n t => .cap (f k) n t
def Vals.remap (g : CapRef → CapRef) (f : Nat → Nat) : List Val → List Val
  | [] => []
  | w :: ws => w.remap g f :: Vals.remap g f ws
def Comp.remap (g : CapRef → CapRef) (f : Nat → Nat) : Comp → Comp
  | .var i => .var i
  | .ret w => .ret (w.remap g f)
  | .letE b d => .letE (b.remap g f) (d.remap g f)
  | .force w => .force (w.remap g f)
  | .fn es ts rs b => .fn (es.map g) (VTys.remap g f ts) (CTys.remap g f rs) (b.remap g f)
  | .app h ws ds => .app (h.remap g f) (Vals.remap g f ws) (Comps.remap g f ds)
  | .global n gs => .global n (Vals.remap g f gs)
  | .bundle fs => .bundle (Fields.remap g f fs)
  | .bundleApp b t => .bundleApp (b.remap g f) t
  | .matchE w bs => .matchE (w.remap g f) (Cases.remap g f bs)
  | .dup w b => .dup (w.remap g f) (b.remap g f)
  | .drop w => .drop (w.remap g f)
  | .handler r cs => .handler (r.remap g f) (Clauses.remap g f cs)
  | .withE bs b => .withE (Bindings.remap g f bs) (b.remap g f)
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
  | .mk n op ts b :: cs => .mk n op (VTys.remap g f ts) (b.remap g f) :: Clauses.remap g f cs
def Bindings.remap (g : CapRef → CapRef) (f : Nat → Nat) : List Binding → List Binding
  | [] => []
  | .mk ns b :: bs => .mk ns (b.remap g f) :: Bindings.remap g f bs
end

def AbortEnv.remap (g : CapRef → CapRef) (f : Nat → Nat) (A : AbortEnv) : AbortEnv :=
  A.map fun e => (f e.1, e.2.remap g f)

def ComputationContext.remap (g : CapRef → CapRef) (f : Nat → Nat) (Δ : ComputationContext) :
    ComputationContext :=
  Δ.map fun e => (Scope.remap g f e.1, e.2.remap g f)

/- The conditions a resource map needs for typing to follow it. -/
structure RemapOK (g : CapRef → CapRef) (f : Nat → Nat) : Prop where
  loc : ∀ l a c, g (.local l a c) = .local (f l) a c
  inj : ∀ a b, f a = f b → a = b
  fresh : ∀ L : List Nat, ∃ L' : List Nat, ∀ l, l ∉ L' → ∃ l0, f l0 = l ∧ l0 ∉ L

/- The map keeps the capability name of each reference in scope. -/
def CapOK (g : CapRef → CapRef) (s : Scope) : Prop := ∀ c, Resource.capability c ∈ s → (g c).cap = c.cap

theorem VTys.remap_eq_map (g : CapRef → CapRef) (f : Nat → Nat) (ts : List VTy) :
    VTys.remap g f ts = ts.map (VTy.remap g f) := by
  induction ts with
  | nil => rfl
  | cons t ts ih => simp [VTys.remap, ih]

theorem CTys.remap_eq_map (g : CapRef → CapRef) (f : Nat → Nat) (rs : List CTy) :
    CTys.remap g f rs = rs.map (CTy.remap g f) := by
  induction rs with
  | nil => rfl
  | cons r rs ih => simp [CTys.remap, ih]

theorem TypeFields.remap_eq_map (g : CapRef → CapRef) (f : Nat → Nat) (fs : List (String × CTy)) :
    TypeFields.remap g f fs = fs.map (fun e => (e.1, e.2.remap g f)) := by
  induction fs with
  | nil => rfl
  | cons e fs ih => obtain ⟨t, r⟩ := e; simp [TypeFields.remap, ih]

theorem Scope.remap_append (g : CapRef → CapRef) (f : Nat → Nat) (a b : Scope) :
    Scope.remap g f (a ++ b) = Scope.remap g f a ++ Scope.remap g f b := List.map_append

theorem Scope.remap_subst (g : CapRef → CapRef) (f : Nat → Nat) (σ : Nat → Scope) (s : Scope) :
    Scope.remap g f (Scope.subst σ s) = Scope.subst (fun k => Scope.remap g f (σ k)) (Scope.remap g f s) := by
  induction s with
  | nil => rfl
  | cons r s ih =>
    rw [Scope.subst_cons, Scope.remap_append, ih]
    simp only [Scope.remap, List.map_cons]
    rw [Scope.subst_cons]
    congr 1
    cases r <;> simp [Scope.subst, Resource.remap]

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
theorem VTy.remap_scopeSubst (g : CapRef → CapRef) (f : Nat → Nat) (σ : Nat → Scope) : ∀ t : VTy,
    (t.scopeSubst σ).remap g f = (t.remap g f).scopeSubst (fun k => Scope.remap g f (σ k))
  | .tag _ | .never | .var _ | .cap _ => rfl
  | .tuple ts => by simp only [VTy.scopeSubst, VTy.remap, VTys.remap_scopeSubst g f σ ts]
  | .union a b => by
    simp only [VTy.scopeSubst, VTy.remap, VTy.remap_scopeSubst g f σ a, VTy.remap_scopeSubst g f σ b]
  | .mu x t => by simp only [VTy.scopeSubst, VTy.remap, VTy.remap_scopeSubst g f σ t]
  | .thunk s r => by
    simp only [VTy.scopeSubst, VTy.remap, CTy.remap_scopeSubst g f σ r, Scope.remap_subst]
theorem VTys.remap_scopeSubst (g : CapRef → CapRef) (f : Nat → Nat) (σ : Nat → Scope) : ∀ ts : List VTy,
    VTys.remap g f (VTys.scopeSubst σ ts) = VTys.scopeSubst (fun k => Scope.remap g f (σ k)) (VTys.remap g f ts)
  | [] => rfl
  | t :: ts => by
    simp only [VTys.scopeSubst, VTys.remap, VTy.remap_scopeSubst g f σ t, VTys.remap_scopeSubst g f σ ts]
theorem CTy.remap_scopeSubst (g : CapRef → CapRef) (f : Nat → Nat) (σ : Nat → Scope) : ∀ r : CTy,
    (r.scopeSubst σ).remap g f = (r.remap g f).scopeSubst (fun k => Scope.remap g f (σ k))
  | .ret t => by simp only [CTy.scopeSubst, CTy.remap, VTy.remap_scopeSubst g f σ t]
  | .fn es vs cs r => by
    simp only [CTy.scopeSubst, CTy.remap, VTys.remap_scopeSubst g f σ vs,
      CTys.remap_scopeSubst g f σ cs, CTy.remap_scopeSubst g f σ r]
  | .bundle fs => by simp only [CTy.scopeSubst, CTy.remap, TypeFields.remap_scopeSubst g f σ fs]
  | .handler r caps => by simp only [CTy.scopeSubst, CTy.remap, VTy.remap_scopeSubst g f σ r]
theorem CTys.remap_scopeSubst (g : CapRef → CapRef) (f : Nat → Nat) (σ : Nat → Scope) : ∀ rs : List CTy,
    CTys.remap g f (CTys.scopeSubst σ rs) = CTys.scopeSubst (fun k => Scope.remap g f (σ k)) (CTys.remap g f rs)
  | [] => rfl
  | r :: rs => by
    simp only [CTys.scopeSubst, CTys.remap, CTy.remap_scopeSubst g f σ r, CTys.remap_scopeSubst g f σ rs]
theorem TypeFields.remap_scopeSubst (g : CapRef → CapRef) (f : Nat → Nat) (σ : Nat → Scope) :
    ∀ fs : List (String × CTy), TypeFields.remap g f (TypeFields.scopeSubst σ fs) =
      TypeFields.scopeSubst (fun k => Scope.remap g f (σ k)) (TypeFields.remap g f fs)
  | [] => rfl
  | (t, r) :: fs => by
    simp only [TypeFields.scopeSubst, TypeFields.remap, CTy.remap_scopeSubst g f σ r,
      TypeFields.remap_scopeSubst g f σ fs]
end

theorem shiftScope_remap (g : CapRef → CapRef) (f : Nat → Nat) :
    (fun k => Scope.remap g f [Resource.call (k + 1)]) = fun k => [Resource.call (k + 1)] := rfl

theorem VTy.remap_shift (g : CapRef → CapRef) (f : Nat → Nat) (t : VTy) :
    t.shift.remap g f = (t.remap g f).shift := by
  unfold VTy.shift; rw [VTy.remap_scopeSubst]; rfl

theorem CTy.remap_shift (g : CapRef → CapRef) (f : Nat → Nat) (r : CTy) :
    r.shift.remap g f = (r.remap g f).shift := by
  unfold CTy.shift; rw [CTy.remap_scopeSubst]; rfl

mutual
theorem VTy.remap_subst (g : CapRef → CapRef) (f : Nat → Nat) (x : String) (u : VTy) : ∀ t : VTy,
    (t.subst x u).remap g f = (t.remap g f).subst x (u.remap g f)
  | .tag _ | .never | .cap _ => rfl
  | .var y => by by_cases h : x = y <;> simp [VTy.subst, VTy.remap, h]
  | .tuple ts => by simp only [VTy.subst, VTy.remap, VTys.remap_subst g f x u ts]
  | .union a b => by
    simp only [VTy.subst, VTy.remap, VTy.remap_subst g f x u a, VTy.remap_subst g f x u b]
  | .mu y t => by
    by_cases h : x = y
    · simp [VTy.subst, VTy.remap, h]
    · simp [VTy.subst, VTy.remap, h, VTy.remap_subst g f x u t]
  | .thunk s r => by simp only [VTy.subst, VTy.remap, CTy.remap_subst g f x u r]
theorem VTys.remap_subst (g : CapRef → CapRef) (f : Nat → Nat) (x : String) (u : VTy) : ∀ ts : List VTy,
    VTys.remap g f (VTys.subst x u ts) = VTys.subst x (u.remap g f) (VTys.remap g f ts)
  | [] => rfl
  | t :: ts => by
    simp only [VTys.subst, VTys.remap, VTy.remap_subst g f x u t, VTys.remap_subst g f x u ts]
theorem CTy.remap_subst (g : CapRef → CapRef) (f : Nat → Nat) (x : String) (u : VTy) : ∀ r : CTy,
    (r.subst x u).remap g f = (r.remap g f).subst x (u.remap g f)
  | .ret t => by simp only [CTy.subst, CTy.remap, VTy.remap_subst g f x u t]
  | .fn es vs cs r => by
    simp only [CTy.subst, CTy.remap, VTys.remap_subst g f x u vs,
      CTys.remap_subst g f x u cs, CTy.remap_subst g f x u r]
  | .bundle fs => by simp only [CTy.subst, CTy.remap, TypeFields.remap_subst g f x u fs]
  | .handler r caps => by simp only [CTy.subst, CTy.remap, VTy.remap_subst g f x u r]
theorem CTys.remap_subst (g : CapRef → CapRef) (f : Nat → Nat) (x : String) (u : VTy) : ∀ rs : List CTy,
    CTys.remap g f (CTys.subst x u rs) = CTys.subst x (u.remap g f) (CTys.remap g f rs)
  | [] => rfl
  | r :: rs => by
    simp only [CTys.subst, CTys.remap, CTy.remap_subst g f x u r, CTys.remap_subst g f x u rs]
theorem TypeFields.remap_subst (g : CapRef → CapRef) (f : Nat → Nat) (x : String) (u : VTy) :
    ∀ fs : List (String × CTy), TypeFields.remap g f (TypeFields.subst x u fs) =
      TypeFields.subst x (u.remap g f) (TypeFields.remap g f fs)
  | [] => rfl
  | (t, r) :: fs => by
    simp only [TypeFields.subst, TypeFields.remap, CTy.remap_subst g f x u r,
      TypeFields.remap_subst g f x u fs]
end

theorem CTy.effects_remap (g : CapRef → CapRef) (f : Nat → Nat) (r : CTy) :
    (r.remap g f).effects = r.effects.map g := by
  cases r <;> simp [CTy.remap, CTy.effects]

theorem VTy.field_remap (g : CapRef → CapRef) (f : Nat → Nat) : ∀ (t : VTy) (i : Nat),
    (t.remap g f).field i = (t.field i).remap g f
  | .tuple ts, i => by
    simp only [VTy.remap, VTy.field, VTys.remap_eq_map, List.getElem?_map]
    cases ts[i]? <;> rfl
  | .union a b, i => by simp only [VTy.remap, VTy.field, VTy.field_remap g f a i, VTy.field_remap g f b i]
  | .tag _, _ | .never, _ | .var _, _ | .mu _ _, _ | .thunk _ _, _ | .cap _, _ => rfl

mutual
theorem patternBindings_remap (g : CapRef → CapRef) (f : Nat → Nat) : ∀ (p : Pat) (t : VTy),
    patternBindings p (t.remap g f) = (patternBindings p t).map (VTy.remap g f)
  | .tag _, _ => rfl
  | .capture, _ => rfl
  | .tuple ps, t => by simp only [patternBindings]; exact patternFields_remap g f ps t 0
theorem patternFields_remap (g : CapRef → CapRef) (f : Nat → Nat) : ∀ (ps : List Pat) (t : VTy) (i : Nat),
    patternFields ps (t.remap g f) i = (patternFields ps t i).map (VTy.remap g f)
  | [], _, _ => rfl
  | p :: ps, t, i => by
    simp only [patternFields, VTy.field_remap, patternBindings_remap g f p, patternFields_remap g f ps t (i + 1),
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
theorem VWF.remap_fixed : VWF s B t → (∀ r ∈ s, Resource.remap g f r = r) → t.remap g f = t
  | .tag, _ | .never, _ | .var _, _ => rfl
  | .tuple h, hs => by simp only [VTy.remap, VWFs.remap_fixed h hs]
  | .union ha hb, hs => by simp only [VTy.remap, VWF.remap_fixed ha hs, VWF.remap_fixed hb hs]
  | .mu h, hs => by simp only [VTy.remap, VWF.remap_fixed h hs]
  | .thunk hi hr, hs => by
    simp only [VTy.remap, CWF.remap_fixed hr (fun r h => hs r (hi r h))]
    congr 1
    exact map_fixed' fun r hr => hs r (hi r hr)
  | .cap hm, hs => by
    have := hs _ hm
    simp only [Resource.remap, Resource.capability.injEq] at this
    simp only [VTy.remap, this]
theorem VWFs.remap_fixed : VWFs s B ts → (∀ r ∈ s, Resource.remap g f r = r) → VTys.remap g f ts = ts
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [VTys.remap, VWF.remap_fixed h hr, VWFs.remap_fixed hs hr]
theorem CWF.remap_fixed : CWF s B r → (∀ r ∈ s, Resource.remap g f r = r) → r.remap g f = r
  | .ret h, hs => by simp only [CTy.remap, VWF.remap_fixed h hs]
  | .fn he hv hc hr, hs => by
    simp only [CTy.remap, VWFs.remap_fixed hv hs, CWFs.remap_fixed hc hs, CWF.remap_fixed hr hs]
    congr 1
    refine map_fixed' fun c hc => ?_
    have := hs _ (he c hc)
    simpa only [Resource.remap, Resource.capability.injEq] using this
  | .bundle h _, hs => by simp only [CTy.remap, TypeFieldsWF.remap_fixed h hs]
  | .handler h, hs => by simp only [CTy.remap, VWF.remap_fixed h hs]
theorem CWFs.remap_fixed : CWFs s B rs → (∀ r ∈ s, Resource.remap g f r = r) → CTys.remap g f rs = rs
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [CTys.remap, CWF.remap_fixed h hr, CWFs.remap_fixed hs hr]
theorem TypeFieldsWF.remap_fixed : TypeFieldsWF s B fs → (∀ r ∈ s, Resource.remap g f r = r) →
    TypeFields.remap g f fs = fs
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [TypeFields.remap, CWF.remap_fixed h hr, TypeFieldsWF.remap_fixed hs hr]
end

theorem VTy.remap_closed (h : VWF [] [] t) : t.remap g f = t :=
  VWF.remap_fixed g f h (fun _ h => (List.not_mem_nil h).elim)

theorem VTys.remap_closed (h : VWFs [] [] ts) : VTys.remap g f ts = ts :=
  VWFs.remap_fixed g f h (fun _ h => (List.not_mem_nil h).elim)

mutual
theorem VWF.remap : VWF s B t → VWF (Scope.remap g f s) B (t.remap g f)
  | .tag => .tag
  | .tuple h => .tuple (VWFs.remap h)
  | .union ha hb => .union (VWF.remap ha) (VWF.remap hb)
  | .never => .never
  | .var hx => .var hx
  | .mu h => .mu (VWF.remap h)
  | .thunk hi hr => .thunk (Included.remap hi) (CWF.remap hr)
  | .cap hm => .cap (Scope.mem_remap (r := .capability _) hm)
theorem VWFs.remap : VWFs s B ts → VWFs (Scope.remap g f s) B (VTys.remap g f ts)
  | .nil => .nil
  | .cons h hs => .cons (VWF.remap h) (VWFs.remap hs)
theorem CWF.remap : CWF s B r → CWF (Scope.remap g f s) B (r.remap g f)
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
theorem CWFs.remap : CWFs s B rs → CWFs (Scope.remap g f s) B (CTys.remap g f rs)
  | .nil => .nil
  | .cons h hs => .cons (CWF.remap h) (CWFs.remap hs)
theorem TypeFieldsWF.remap : TypeFieldsWF s B fs → TypeFieldsWF (Scope.remap g f s) B (TypeFields.remap g f fs)
  | .nil => .nil
  | .cons h hs => .cons (CWF.remap h) (TypeFieldsWF.remap hs)
end

mutual
theorem SubV.remap : SubV a b → SubV (a.remap g f) (b.remap g f)
  | .refl => .refl
  | .trans ha hb => .trans (SubV.remap ha) (SubV.remap hb)
  | .never => .never
  | .unionLeft => .unionLeft
  | .unionRight => .unionRight
  | .unionElim ha hb => .unionElim (SubV.remap ha) (SubV.remap hb)
  | .tuple h => .tuple (SubVs.remap h)
  | .thunk hi h => .thunk (Included.remap hi) (SubC.remap h)
theorem SubC.remap : SubC a b → SubC (a.remap g f) (b.remap g f)
  | .refl => .refl
  | .trans ha hb => .trans (SubC.remap ha) (SubC.remap hb)
  | .ret h => .ret (SubV.remap h)
  | .fn he hv hc hr => .fn (Included.map' g he) (SubVs.remap hv) (SubCs.remap hc) (SubC.remap hr)
  | .bundle h => .bundle (SubFields.remap h)
  | .handler h => .handler h
theorem SubVs.remap : SubVs a b → SubVs (VTys.remap g f a) (VTys.remap g f b)
  | .nil => .nil
  | .cons h hs => .cons (SubV.remap h) (SubVs.remap hs)
theorem SubCs.remap : SubCs a b → SubCs (CTys.remap g f a) (CTys.remap g f b)
  | .nil => .nil
  | .cons h hs => .cons (SubC.remap h) (SubCs.remap hs)
theorem SubFields.remap : SubFields a b → SubFields (TypeFields.remap g f a) (TypeFields.remap g f b)
  | .nil => .nil
  | .cons h hs => .cons (SubC.remap h) (SubFields.remap hs)
end

theorem shapeS_remap (h : ShapeS u v) : ∀ t, u = t.remap g f → ShapeS t v := by
  induction h using ShapeS.rec
    (motive_2 := fun us vs _ => ∀ ts, us = VTys.remap g f ts → ShapesS ts vs)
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

theorem shape_remap (h : Shape (t.remap g f) v) : Shape t v :=
  shapeS_shape (shapeS_remap g f (shape_shapeS h) t rfl)
end

end Lumo.Soundness.Unified
