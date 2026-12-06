import Lumo.Soundness.UnifiedExhaustive
import Lumo.Soundness.UnifiedUnlabel
import Lumo.Soundness.UnifiedInterpreter

set_option linter.unusedSimpArgs false
set_option linter.unusedSectionVars false

/-! An algorithmic type checker for annotated LTIR. An annotated term records the types
that `CompTy` leaves implicit: thunk captures and results, `roll`/`unroll` mu types, the
intermediate types of `let`, `app`, `match`, and the boundary label at which a `with`
body or handler clause is checked. Erasing the annotations gives a `Comp`. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

deriving instance DecidableEq for Operation
deriving instance DecidableEq for FunctionSig

mutual
inductive AVal where
  | var (index : Nat) (type : VTy)
  | tag (name : String)
  | tuple (fields : List AVal)
  | thunk (captures : Scope) (result : CTy) (body : AComp)
  | roll (x : String) (body : VTy) (payload : AVal)
  | unroll (x : String) (body : VTy) (value : AVal)
  | cap (boundary : Nat) (slot cap : String)
inductive AComp where
  | var (index : Nat) (type : CTy)
  | ret (value : AVal)
  | letE (type : VTy) (first body : AComp)
  | force (captures : Scope) (result : CTy) (value : AVal)
  | fn (pc : Scope) (effects : EffectSet) (values : List VTy) (computations : List CTy) (result : CTy)
      (body : AComp)
  | app (effects : EffectSet) (values : List VTy) (computations : List CTy) (result : CTy)
      (callee : AComp) (args : List AVal) (comps : List AComp)
  | global (f : FunctionSig) (refs : EffectSet) (caps : List AVal)
  | bundle (fields : List AField)
  | bundleApp (types : List (String × CTy)) (result : CTy) (target : AComp) (tag : String)
  | matchE (type : VTy) (result : CTy) (value : AVal) (cases : List ACase)
  | dup (type : VTy) (value : AVal) (body : AComp)
  | drop (value : AVal)
  | handler (result : VTy) (caps : List String) (clauses : List AClause)
  | withE (result : VTy) (boundary : Nat) (bindings : List ABinding) (body : AComp)
  | perform (ref : CapRef) (o : Operation) (cap : AVal) (op : String) (args : List AVal)
  | abortAt (boundary : Nat) (type : VTy) (value : AVal)
inductive AField where
  | mk (tag : String) (type : CTy) (body : AComp)
inductive ACase where
  | mk (pat : Pat) (body : AComp)
inductive AClause where
  | mk (cap op : String) (params : List VTy) (boundary : Nat) (body : AComp)
inductive ABinding where
  | mk (names : List (String × String)) (handler : AComp)
end

mutual
def AVal.erase : AVal → Val
  | .var i _ => .var i
  | .tag n => .tag n
  | .tuple vs => .tuple (AVals.erase vs)
  | .thunk _ _ b => .thunk b.erase
  | .roll _ _ v => .roll v.erase
  | .unroll _ _ v => .unroll v.erase
  | .cap l a c => .cap l a c
def AVals.erase : List AVal → List Val
  | [] => []
  | v :: vs => v.erase :: AVals.erase vs
def AComp.erase : AComp → Comp
  | .var i _ => .var i
  | .ret v => .ret v.erase
  | .letE _ c b => .letE c.erase b.erase
  | .force _ _ v => .force v.erase
  | .fn _ es vs cs _ b => .fn es vs cs b.erase
  | .app _ _ _ _ f vs cs => .app f.erase (AVals.erase vs) (AComps.erase cs)
  | .global f _ caps => .global f.name (AVals.erase caps)
  | .bundle fs => .bundle (AFields.erase fs)
  | .bundleApp _ _ c tag => .bundleApp c.erase tag
  | .matchE _ _ v cs => .matchE v.erase (ACases.erase cs)
  | .dup _ v b => .dup v.erase b.erase
  | .drop v => .drop v.erase
  | .handler r _ cs => .handler r (AClauses.erase cs)
  | .withE _ _ bs b => .withE (ABindings.erase bs) b.erase
  | .perform _ _ c op vs => .perform c.erase op (AVals.erase vs)
  | .abortAt l _ v => .abortAt l v.erase
def AComps.erase : List AComp → List Comp
  | [] => []
  | c :: cs => c.erase :: AComps.erase cs
def AFields.erase : List AField → List (String × Comp)
  | [] => []
  | .mk t _ c :: fs => (t, c.erase) :: AFields.erase fs
def ACases.erase : List ACase → List (Pat × Comp)
  | [] => []
  | .mk p b :: cs => (p, b.erase) :: ACases.erase cs
def AClauses.erase : List AClause → List Clause
  | [] => []
  | .mk cap op ts l b :: cs => .mk cap op ts (b.erase.unlabel l) :: AClauses.erase cs
def ABindings.erase : List ABinding → List Binding
  | [] => []
  | .mk ns h :: bs => .mk ns h.erase :: ABindings.erase bs
end

mutual
def AVal.ty : AVal → VTy
  | .var _ t => t
  | .tag n => .tag n
  | .tuple vs => .tuple (AVals.ty vs)
  | .thunk c r _ => .thunk c r
  | .roll x t _ => .mu x t
  | .unroll x t _ => t.subst x (.mu x t)
  | .cap l a c => .cap (.local l a c)
def AVals.ty : List AVal → List VTy
  | [] => []
  | v :: vs => v.ty :: AVals.ty vs
end

def AFields.types : List AField → List (String × CTy)
  | [] => []
  | .mk t r _ :: fs => (t, r) :: AFields.types fs

def AComp.ty : AComp → CTy
  | .var _ r => r
  | .ret v => .ret v.ty
  | .letE _ _ b => b.ty
  | .force _ r _ => r
  | .fn _ es vs cs r _ => .fn es vs cs r
  | .app _ _ _ r _ _ _ => r
  | .global f refs _ => f.type refs
  | .bundle fs => .bundle (AFields.types fs)
  | .bundleApp _ r _ _ => r
  | .matchE _ r _ _ => r
  | .dup _ _ b => b.ty
  | .drop _ => .ret (.tuple [])
  | .handler r caps _ => .handler r caps
  | .withE r _ _ _ => .ret r
  | .perform _ o _ _ _ => .ret o.result
  | .abortAt _ t _ => .ret t

/-! Decidable pieces. -/

/-- The head type reaches the expected one: equal, or a formed supertype. -/
def wideC (s : Scope) (q r : CTy) : Bool := decide (q = r) || (subC q r && cwf s [] r)

theorem wideC_iff : wideC s q r = true ↔ Widen s q r := by
  simp [wideC, Widen, subC_iff_SubC, cwf_iff]

def capEffects (c : Scope) : EffectSet :=
  c.filterMap fun r => match r with | .capability c => some c | _ => none

def opAt (sig : Signature) (cap op : String) (o : Operation) : Bool :=
  sig.capabilities.any fun d => decide (d.name = cap) && memb o d.operations && decide (o.name = op)

theorem opAt_iff : opAt sig cap op o = true ↔ OperationAt sig cap op o := by
  simp [opAt, OperationAt, and_assoc]

def AbortEnv.labels (A : AbortEnv) : List Nat := A.flatMap fun e => e.1 :: e.2.labels

def Ctx.labels (Δ : ComputationContext) : List Nat := Δ.flatMap fun e => Scope.labels e.1 ++ e.2.labels

/-- Labels that a boundary chosen for checking must avoid. -/
def ctxLabels (s : Scope) (A : AbortEnv) (Γ : List VTy) (Δ : ComputationContext) (es : EffectSet) : List Nat :=
  Scope.labels s ++ A.labels ++ VTys.labels Γ ++ Ctx.labels Δ ++ es.flatMap Effects.CapRef.labels

/-- The parts of `ClausesTy` that only look at clause keys and the signature. -/
def clausesShape (sig : Signature) (caps : List String) (cs : List Clause) : Bool :=
  caps.all (fun cap => sig.capabilities.any fun d => decide (d.name = cap)) &&
  cs.all (fun cl => match cl with
    | .mk cap op ts _ => memb cap caps && sig.capabilities.any fun d => decide (d.name = cap) &&
        d.operations.any fun o => decide (o.name = op) && decide (ts = o.params)) &&
  caps.all (fun cap => sig.capabilities.all fun d => !decide (d.name = cap) ||
    d.operations.all fun o => cs.any fun cl => match cl with
      | .mk cap' op ts _ => decide (cap' = cap) && decide (op = o.name) && decide (ts = o.params)) &&
  decide (Clauses.keys cs).Nodup

/-! The checker. `okV`/`okC` check a term at its recorded head type. -/

mutual
def okV (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → AVal → Bool
  | s, _, Γ, _, .var i t => decide (Γ[i]? = some t) && vwf s [] t
  | _, _, _, _, .tag _ => true
  | s, A, Γ, Δ, .tuple vs => okVs sig s A Γ Δ vs
  | s, A, Γ, Δ, .thunk c r b => inclb c s && cwf c [] r &&
      okC sig c (restrictb A c) Γ Δ (capEffects c) b && wideC c b.ty r
  | s, A, Γ, Δ, .roll x t v => vwf s [] (.mu x t) &&
      okV sig s A Γ Δ v && subV v.ty (t.subst x (.mu x t)) && vwf s [] (t.subst x (.mu x t))
  | s, A, Γ, Δ, .unroll x t v => okV sig s A Γ Δ v && subV v.ty (.mu x t) && vwf s [] (.mu x t) &&
      vwf s [] (t.subst x (.mu x t))
  | s, _, _, _, .cap l a c => memb (Resource.capability (.local l a c)) s
def okVs (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → List AVal → Bool
  | _, _, _, _, [] => true
  | s, A, Γ, Δ, v :: vs => okV sig s A Γ Δ v && okVs sig s A Γ Δ vs
def checkVs (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → List AVal → List VTy → Bool
  | _, _, _, _, [], [] => true
  | s, A, Γ, Δ, v :: vs, t :: ts => okV sig s A Γ Δ v && subV v.ty t && vwf s [] t &&
      checkVs sig s A Γ Δ vs ts
  | _, _, _, _, _, _ => false
def okC (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → EffectSet → AComp → Bool
  | s, _, _, Δ, es, .var i r => match Δ[i]? with
    | some (sc, r') => decide (r' = r) && inclb sc s && effInclb r.effects es && cwf s [] r
    | none => false
  | s, A, Γ, Δ, _, .ret v => okV sig s A Γ Δ v
  | s, A, Γ, Δ, es, .letE t c b => okC sig s A Γ Δ es c && wideC s c.ty (.ret t) &&
      okC sig s A (t :: Γ) Δ es b
  | s, A, Γ, Δ, _, .force c r v => okV sig s A Γ Δ v && subV v.ty (.thunk c r) && vwf s [] (.thunk c r)
  | s, A, Γ, Δ, _, .fn pc fs vs cs r b => inclb pc s && cwfs pc [] cs && cwf s [] (.fn fs vs cs r) &&
      okC sig (.call 0 :: Scope.shift s) (shiftAbortEnv A) ((vs ++ Γ).map VTy.shift) (enterContext pc cs Δ) fs b &&
      wideC (.call 0 :: Scope.shift s) b.ty r.shift
  | s, A, Γ, Δ, es, .app fs ts rs r f vs cs => okC sig s A Γ Δ es f && wideC s f.ty (.fn fs ts rs r) &&
      effInclb fs es && checkVs sig s A Γ Δ vs ts && checkCs sig s A Γ Δ cs rs
  | s, A, Γ, Δ, _, .global f refs caps => memb f sig.functions &&
      decide (refs.map Effects.CapRef.cap = f.capabilities) &&
      checkVs sig s A Γ Δ caps (refs.map VTy.cap) && inclb (refScope refs) s && cwf s [] (f.type refs)
  | s, A, Γ, Δ, es, .bundle fs => okFields sig s A Γ Δ es fs &&
      decide ((AFields.erase fs).map Prod.fst).Nodup
  | s, A, Γ, Δ, es, .bundleApp ts r c tag => okC sig s A Γ Δ es c && wideC s c.ty (.bundle ts) &&
      memb (tag, r) ts
  | s, A, Γ, Δ, es, .matchE t r v cs => okV sig s A Γ Δ v && subV v.ty t && vwf s [] t &&
      covers ((ACases.erase cs).map fun pb => [pb.1]) [t] && okCases sig s A Γ Δ es t r cs
  | s, A, Γ, Δ, es, .dup t v b => okV sig s A Γ Δ v && subV v.ty t && vwf s [] t &&
      okC sig s A (t :: Γ) Δ es b
  | s, A, Γ, Δ, _, .drop v => okV sig s A Γ Δ v
  | s, A, Γ, Δ, es, .handler r caps cs => vwf s [] r && decide caps.Nodup &&
      clausesShape sig caps (AClauses.erase cs) && okClauses sig s A Γ Δ es r cs
  | s, A, Γ, Δ, es, .withE r l bs b => vwf s [] r &&
      decide ((Bindings.names (ABindings.erase bs)).map Prod.fst).Nodup &&
      okBindings sig s A Γ Δ es r bs &&
      !memb l (ctxLabels s A Γ Δ es ++ b.erase.labels) &&
      okC sig (capScope l (Bindings.names (ABindings.erase bs)) ++ s) A
        (capTypes l (Bindings.names (ABindings.erase bs)) ++ Γ) Δ
        (capRefs l (Bindings.names (ABindings.erase bs)) ++ es) b &&
      wideC (capScope l (Bindings.names (ABindings.erase bs)) ++ s) b.ty (.ret r)
  | s, A, Γ, Δ, _, .perform ref o c op vs => okV sig s A Γ Δ c && subV c.ty (.cap ref) &&
      vwf s [] (.cap ref) && opAt sig ref.cap op o && checkVs sig s A Γ Δ vs o.params &&
      vwf (ResumptionScope s) [] o.result
  | s, A, Γ, Δ, _, .abortAt l _ v => match A.lookup l with
    | some r => memb (Resource.abort l) s && okV sig s A Γ Δ v && subV v.ty r && vwf s [] r
    | none => false
def checkCs (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → List AComp → List CTy → Bool
  | _, _, _, _, [], [] => true
  | s, A, Γ, Δ, c :: cs, r :: rs => okC sig s A Γ Δ r.effects c && wideC s c.ty r &&
      checkCs sig s A Γ Δ cs rs
  | _, _, _, _, _, _ => false
def okFields (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → EffectSet →
    List AField → Bool
  | _, _, _, _, _, [] => true
  | s, A, Γ, Δ, es, .mk _ r c :: fs => okC sig s A Γ Δ es c && wideC s c.ty r &&
      okFields sig s A Γ Δ es fs
def okCases (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → EffectSet →
    VTy → CTy → List ACase → Bool
  | _, _, _, _, _, _, _, [] => true
  | s, A, Γ, Δ, es, t, r, .mk p b :: cs => casePattern? p &&
      okC sig s A (patternBindings p t ++ Γ) Δ es b && wideC s b.ty r && okCases sig s A Γ Δ es t r cs
def okClauses (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → EffectSet →
    VTy → List AClause → Bool
  | _, _, _, _, _, _, [] => true
  | s, A, Γ, Δ, es, r, .mk cap op ts l b :: cs =>
      !memb l (ctxLabels s A Γ Δ es ++ r.labels ++ (b.erase.unlabel l).labels) &&
      sig.capabilities.all (fun d => !decide (d.name = cap) || d.operations.all fun o =>
        !(decide (o.name = op) && decide (o.params = ts)) ||
        (okC sig (.abort l :: s) ((l, r) :: A) (o.params ++ Γ) Δ es b &&
          wideC (.abort l :: s) b.ty (.ret o.result))) &&
      okClauses sig s A Γ Δ es r cs
def okBindings (sig : Signature) : Scope → AbortEnv → List VTy → ComputationContext → EffectSet →
    VTy → List ABinding → Bool
  | _, _, _, _, _, _, [] => true
  | s, A, Γ, Δ, es, r, .mk ns h :: bs => okC sig s A Γ Δ es h && wideC s h.ty (.handler r (ns.map Prod.snd)) &&
      okBindings sig s A Γ Δ es r bs
end

/-! Moving a derivation from the boundary the checker used to any other fresh one. -/

theorem VTys.labels_mem {Γ : List VTy} (h : t ∈ Γ) : ∀ k ∈ t.labels, k ∈ VTys.labels Γ := by
  induction Γ with
  | nil => cases h
  | cons u Γ ih =>
    intro k hk
    simp only [VTys.labels, List.mem_append]
    rcases List.mem_cons.mp h with rfl | h
    · exact .inl hk
    · exact .inr (ih h k hk)

section
variable {la lb : Nat}

theorem ctx_swap_fixed (ha : la ∉ ctxLabels s A Γ Δ es) (hb : lb ∉ ctxLabels s A Γ Δ es) :
    Scope.remap (swapRef la lb) (swapLabel la lb) s = s ∧
    AbortEnv.remap (swapRef la lb) (swapLabel la lb) A = A ∧
    Γ.map (VTy.remap (swapRef la lb) (swapLabel la lb)) = Γ ∧
    ComputationContext.remap (swapRef la lb) (swapLabel la lb) Δ = Δ ∧
    es.map (swapRef la lb) = es := by
  simp only [ctxLabels, List.mem_append, not_or] at ha hb
  obtain ⟨⟨⟨⟨hs, hA⟩, hΓ⟩, hΔ⟩, hes⟩ := ha
  obtain ⟨⟨⟨⟨hs', hA'⟩, hΓ'⟩, hΔ'⟩, hes'⟩ := hb
  refine ⟨Scope.remap_swap_fixed hs hs', ?_, ?_, ?_, effects_swap_fixed hes hes'⟩
  · apply map_fixed'
    rintro ⟨k, t⟩ hm
    have hk : ∀ x, x ∈ (k :: t.labels) → x ∈ AbortEnv.labels A :=
      fun x hx => List.mem_flatMap.mpr ⟨(k, t), hm, hx⟩
    simp only [Prod.mk.injEq]
    exact ⟨swapLabel_of_ne (fun h => hA (hk _ (h ▸ List.mem_cons_self)))
        (fun h => hA' (hk _ (h ▸ List.mem_cons_self))),
      VTy.swap_fixed t la lb (fun h => hA (hk _ (List.mem_cons_of_mem _ h)))
        (fun h => hA' (hk _ (List.mem_cons_of_mem _ h)))⟩
  · apply map_fixed'
    intro t hm
    exact VTy.swap_fixed t la lb (fun h => hΓ (VTys.labels_mem hm _ h)) (fun h => hΓ' (VTys.labels_mem hm _ h))
  · apply map_fixed'
    rintro ⟨sc, r⟩ hm
    have hk : ∀ x, x ∈ Scope.labels sc ++ r.labels → x ∈ Ctx.labels Δ :=
      fun x hx => List.mem_flatMap.mpr ⟨(sc, r), hm, hx⟩
    simp only [Prod.mk.injEq]
    exact ⟨Scope.remap_swap_fixed (fun h => hΔ (hk _ (List.mem_append_left _ h)))
        (fun h => hΔ' (hk _ (List.mem_append_left _ h))),
      CTy.swap_fixed r la lb (fun h => hΔ (hk _ (List.mem_append_right _ h)))
        (fun h => hΔ' (hk _ (List.mem_append_right _ h)))⟩
end

theorem swapLabel_right' (a b : Nat) : swapLabel a b b = a := by simp [swapLabel]

/-- A clause body checked at boundary `l0` is typed at every boundary fresh like `l0`. -/
theorem clause_transport {b : Comp} (hsig : sig.WellFormed) (hst : SigFormed sig)
    (hp : VWFs [] [] ps) (hres : VWF [] [] res)
    (h : CompTy sig (.abort l0 :: s) ((l0, r) :: A) (ps ++ Γ) Δ es (b.labelAbort l0) (.ret res))
    (hff : FrameFree (b.labelAbort l0))
    (h0 : l0 ∉ ctxLabels s A Γ Δ es ++ r.labels ++ b.labels)
    (h1 : l ∉ ctxLabels s A Γ Δ es ++ r.labels ++ b.labels) :
    CompTy sig (.abort l :: s) ((l, r) :: A) (ps ++ Γ) Δ es (b.labelAbort l) (.ret res) := by
  simp only [List.mem_append, not_or] at h0 h1
  obtain ⟨hs, hA, hΓ, hΔ, hes⟩ := ctx_swap_fixed h0.1.1 h1.1.1
  have := CompTy.remap (swap_remapOK l0 l) hsig (hst.stable _ _) h hff (swap_capOK _ _ _)
  simp only [Scope.remap, List.map_cons, Resource.remap, swapLabel_left] at this
  rw [show List.map (Resource.remap (swapRef l0 l) (swapLabel l0 l)) s = s from hs] at this
  simp only [AbortEnv.remap, List.map_cons, swapLabel_left] at this
  rw [show List.map (fun e => (swapLabel l0 l e.1, e.2.remap (swapRef l0 l) (swapLabel l0 l))) A = A from hA,
    VTy.swap_fixed r l0 l h0.1.2 h1.1.2, List.map_append, ← VTys.remap_eq_map, VTys.remap_closed _ _ hp, hΓ, hΔ, hes,
    Comp.remap_labelAbort, swapLabel_left, Comp.swap_fixed b l0 l h0.2 h1.2] at this
  simpa [CTy.remap, VTy.remap_closed _ _ hres] using this

/-- A `with` body checked at boundary `l0` is typed at every boundary fresh like `l0`. -/
theorem with_transport {b : Comp} (hsig : sig.WellFormed) (hst : SigFormed sig) (hr : VWF s [] r)
    (h : CompTy sig (capScope l0 ns ++ s) A (capTypes l0 ns ++ Γ) Δ (capRefs l0 ns ++ es) b (.ret r))
    (hff : FrameFree b)
    (h0 : l0 ∉ ctxLabels s A Γ Δ es ++ b.labels)
    (h1 : l ∉ ctxLabels s A Γ Δ es ++ b.labels) :
    CompTy sig (capScope l ns ++ s) A (capTypes l ns ++ Γ) Δ (capRefs l ns ++ es) b (.ret r) := by
  simp only [List.mem_append, not_or] at h0 h1
  obtain ⟨hs, hA, hΓ, hΔ, hes⟩ := ctx_swap_fixed h0.1 h1.1
  have hsl : l0 ∉ Scope.labels s := fun h => h0.1 (by simp [ctxLabels, h])
  have hsl' : l ∉ Scope.labels s := fun h => h1.1 (by simp [ctxLabels, h])
  have := CompTy.remap (swap_remapOK l0 l) hsig (hst.stable _ _) h hff (swap_capOK _ _ _)
  simp only [Scope.remap_append, capScope_remap (swap_remapOK l0 l), swapLabel_left, hs, hA, hΓ, hΔ,
    List.map_append, capTypes_remap (swap_remapOK l0 l), capRefs_remap (swap_remapOK l0 l), hes,
    Comp.swap_fixed b l0 l h0.2 h1.2, CTy.remap, VTy.swap_fixed_of hr hsl hsl'] at this
  exact this

theorem forall_clause {P : Clause → Prop} {cs : List Clause} :
    (∀ cl ∈ cs, P cl) ↔ ∀ cap op ts b, Clause.mk cap op ts b ∈ cs → P (.mk cap op ts b) :=
  ⟨fun h cap op ts b hm => h _ hm, fun h cl hm => by obtain ⟨cap, op, ts, b⟩ := cl; exact h _ _ _ _ hm⟩

theorem exists_clause {P : Clause → Prop} {cs : List Clause} :
    (∃ cl ∈ cs, P cl) ↔ ∃ cap op ts b, Clause.mk cap op ts b ∈ cs ∧ P (.mk cap op ts b) :=
  ⟨fun ⟨cl, hm, h⟩ => by obtain ⟨cap, op, ts, b⟩ := cl; exact ⟨_, _, _, _, hm, h⟩,
   fun ⟨_, _, _, _, hm, h⟩ => ⟨_, hm, h⟩⟩

theorem clausesShape_iff : clausesShape sig caps cs = true ↔
    ((∀ cap ∈ caps, ∃ d ∈ sig.capabilities, d.name = cap) ∧
    (∀ cap op ts b, Clause.mk cap op ts b ∈ cs → cap ∈ caps ∧ ∃ o, OperationAt sig cap op o ∧ ts = o.params) ∧
    (∀ cap ∈ caps, ∀ op o, OperationAt sig cap op o → ∃ b, Clause.mk cap op o.params b ∈ cs)) ∧
    (Clauses.keys cs).Nodup := by
  simp only [clausesShape, Bool.and_eq_true, List.all_eq_true, List.any_eq_true, decide_eq_true_eq,
    Bool.or_eq_true, Bool.not_eq_true', decide_eq_false_iff_not, memb_iff]
  rw [forall_clause]
  simp only [OperationAt, Bool.and_eq_true, List.any_eq_true, decide_eq_true_eq, memb_iff]
  constructor
  · rintro ⟨⟨⟨h1, h2⟩, h3⟩, h4⟩
    refine ⟨⟨h1, fun cap op ts b hm => ?_, ?_⟩, h4⟩
    · obtain ⟨hc, d, hd, hn, o, ho, hon, rfl⟩ := h2 cap op ts b hm
      exact ⟨hc, o, ⟨d, hd, hn, ho, hon⟩, rfl⟩
    · rintro cap hc op o ⟨d, hd, rfl, ho, rfl⟩
      rcases h3 _ hc d hd with h | h
      · exact absurd rfl h
      · obtain ⟨cl, hm, he⟩ := h o ho
        obtain ⟨cap', op', ts, b⟩ := cl
        simp only [Bool.and_eq_true, decide_eq_true_eq] at he
        obtain ⟨⟨rfl, rfl⟩, rfl⟩ := he
        exact ⟨b, hm⟩
  · rintro ⟨⟨h1, h2, h3⟩, h4⟩
    refine ⟨⟨⟨h1, fun cap op ts b hm => ?_⟩, fun cap hc d hd => ?_⟩, h4⟩
    · obtain ⟨hc, o, ⟨d, hd, hn, ho, hon⟩, rfl⟩ := h2 cap op ts b hm
      exact ⟨hc, d, hd, hn, o, ho, hon, rfl⟩
    · by_cases hn : d.name = cap
      · refine .inr fun o ho => ?_
        obtain ⟨b, hm⟩ := h3 cap hc o.name o ⟨d, hd, hn, ho, rfl⟩
        exact ⟨_, hm, by simp⟩
      · exact .inl hn

@[simp] theorem memb_eq_false {α : Type} [DecidableEq α] {x : α} {l : List α} : memb x l = false ↔ x ∉ l := by
  rw [← Bool.not_eq_true, memb_iff]

/-! Erased terms carry no run-time frames. -/

mutual
theorem AVal.erase_frameFree : ∀ v : AVal, v.erase.FrameFree
  | .var _ _ | .tag _ | .cap _ _ _ => trivial
  | .tuple vs => AVals.erase_frameFree vs
  | .thunk _ _ b => AComp.erase_frameFree b
  | .roll _ _ v | .unroll _ _ v => AVal.erase_frameFree v
theorem AVals.erase_frameFree : ∀ vs : List AVal, Vals.FrameFree (AVals.erase vs)
  | [] => trivial
  | v :: vs => ⟨AVal.erase_frameFree v, AVals.erase_frameFree vs⟩
theorem AComp.erase_frameFree : ∀ c : AComp, FrameFree c.erase
  | .var _ _ => trivial
  | .ret v | .force _ _ v | .drop v | .abortAt _ _ v => AVal.erase_frameFree v
  | .letE _ c b => ⟨AComp.erase_frameFree c, AComp.erase_frameFree b⟩
  | .fn _ _ _ _ _ b => AComp.erase_frameFree b
  | .app _ _ _ _ f vs cs => ⟨AComp.erase_frameFree f, AVals.erase_frameFree vs, AComps.erase_frameFree cs⟩
  | .global _ _ caps => AVals.erase_frameFree caps
  | .bundle fs => AFields.erase_frameFree fs
  | .bundleApp _ _ c _ => AComp.erase_frameFree c
  | .matchE _ _ v cs => ⟨AVal.erase_frameFree v, ACases.erase_frameFree cs⟩
  | .dup _ v b => ⟨AVal.erase_frameFree v, AComp.erase_frameFree b⟩
  | .handler _ _ cs => AClauses.erase_frameFree cs
  | .withE _ _ bs b => ⟨ABindings.erase_frameFree bs, AComp.erase_frameFree b⟩
  | .perform _ _ c _ vs => ⟨AVal.erase_frameFree c, AVals.erase_frameFree vs⟩
theorem AComps.erase_frameFree : ∀ cs : List AComp, Comps.FrameFree (AComps.erase cs)
  | [] => trivial
  | c :: cs => ⟨AComp.erase_frameFree c, AComps.erase_frameFree cs⟩
theorem AFields.erase_frameFree : ∀ fs : List AField, Fields.FrameFree (AFields.erase fs)
  | [] => trivial
  | .mk _ _ c :: fs => ⟨AComp.erase_frameFree c, AFields.erase_frameFree fs⟩
theorem ACases.erase_frameFree : ∀ cs : List ACase, Cases.FrameFree (ACases.erase cs)
  | [] => trivial
  | .mk _ b :: cs => ⟨AComp.erase_frameFree b, ACases.erase_frameFree cs⟩
theorem AClauses.erase_frameFree : ∀ cs : List AClause, Clauses.FrameFree (AClauses.erase cs)
  | [] => trivial
  | .mk _ _ _ l b :: cs => ⟨Comp.frameFree_unlabel _ l (AComp.erase_frameFree b), AClauses.erase_frameFree cs⟩
theorem ABindings.erase_frameFree : ∀ bs : List ABinding, Bindings.FrameFree (ABindings.erase bs)
  | [] => trivial
  | .mk _ h :: bs => ⟨AComp.erase_frameFree h, ABindings.erase_frameFree bs⟩
end

/-! Soundness: every accepted term is typed by `CompTy`. -/

theorem capEffects_eq (c : Scope) : capEffects c =
    c.filterMap fun r => match r with | .capability c => some c | _ => none := rfl

section
variable {sig : Signature} (hsig : sig.WellFormed) (hst : SigFormed sig)
include hsig hst

theorem checkV_sound (hv : ValTy sig s A Γ Δ v q) (hs : subV q t = true) (hw : vwf s [] t = true) :
    ValTy sig s A Γ Δ v t :=
  .sub hv (subV_sound hs) ((vwf_iff _ _ _).mp hw)

theorem op_closed (ho : OperationAt sig cap op o) : VWFs [] [] o.params ∧ VWF [] [] o.result := by
  obtain ⟨d, hd, _, ho, _⟩ := ho
  exact (hsig.2.2 d hd).2.1 o ho

mutual
theorem okV_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext} (v : AVal),
    okV sig s A Γ Δ v = true → ValTy sig s A Γ Δ v.erase v.ty
  | _, _, _, _, .var i t, h => by
    simp only [okV, Bool.and_eq_true, decide_eq_true_eq] at h
    exact .var h.1 ((vwf_iff _ _ _).mp h.2)
  | _, _, _, _, .tag _, _ => .tag
  | _, _, _, _, .tuple vs, h => by
    simp only [okV] at h
    exact .tuple (okVs_sound vs h)
  | _, A, _, _, .thunk c r b, h => by
    simp only [okV, Bool.and_eq_true] at h
    obtain ⟨⟨⟨hi, hw⟩, hb⟩, hwd⟩ := h
    have hb' := (wideC_iff.mp hwd).cast (okC_sound b hb)
    rw [← restrict_eq] at hb'
    exact .thunk (inclb_iff.mp hi) ((cwf_iff _ _ _).mp hw) hb'
  | _, _, _, _, .roll x t v, h => by
    simp only [okV, Bool.and_eq_true] at h
    obtain ⟨⟨⟨hw, hv⟩, hs⟩, hw'⟩ := h
    exact .roll ((vwf_iff _ _ _).mp hw) (checkV_sound hsig hst (okV_sound v hv) hs hw')
  | _, _, _, _, .unroll x t v, h => by
    simp only [okV, Bool.and_eq_true] at h
    obtain ⟨⟨⟨hv, hs⟩, hw⟩, hw'⟩ := h
    exact .unroll (checkV_sound hsig hst (okV_sound v hv) hs hw) ((vwf_iff _ _ _).mp hw) ((vwf_iff _ _ _).mp hw')
  | _, _, _, _, .cap l a c, h => by
    simp only [okV, memb_iff] at h
    exact .cap h
theorem okVs_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext} (vs : List AVal),
    okVs sig s A Γ Δ vs = true → ValsTy sig s A Γ Δ (AVals.erase vs) (AVals.ty vs)
  | _, _, _, _, [], _ => .nil
  | _, _, _, _, v :: vs, h => by
    simp only [okVs, Bool.and_eq_true] at h
    exact .cons (okV_sound v h.1) (okVs_sound vs h.2)
theorem checkVs_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext}
    (vs : List AVal) (ts : List VTy), checkVs sig s A Γ Δ vs ts = true → ValsTy sig s A Γ Δ (AVals.erase vs) ts
  | _, _, _, _, [], [], _ => .nil
  | _, _, _, _, v :: vs, t :: ts, h => by
    simp only [checkVs, Bool.and_eq_true] at h
    obtain ⟨⟨⟨hv, hs⟩, hw⟩, hvs⟩ := h
    exact .cons (checkV_sound hsig hst (okV_sound v hv) hs hw) (checkVs_sound vs ts hvs)
  | _, _, _, _, [], _ :: _, h | _, _, _, _, _ :: _, [], h => by simp [checkVs] at h
theorem okC_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext} {es : EffectSet}
    (c : AComp), okC sig s A Γ Δ es c = true → CompTy sig s A Γ Δ es c.erase c.ty
  | _, _, _, Δ, _, .var i r, h => by
    simp only [okC] at h
    split at h
    · rename_i sc r' hl
      simp only [Bool.and_eq_true, decide_eq_true_eq] at h
      obtain ⟨⟨⟨rfl, hi⟩, he⟩, hw⟩ := h
      exact .var hl (inclb_iff.mp hi) (effInclb_iff.mp he) ((cwf_iff _ _ _).mp hw)
    · cases h
  | _, _, _, _, _, .ret v, h => by
    simp only [okC] at h
    exact .ret (okV_sound v h)
  | _, _, _, _, _, .letE t c b, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨hc, hw⟩, hb⟩ := h
    exact .letE ((wideC_iff.mp hw).cast (okC_sound c hc)) (okC_sound b hb)
  | _, _, _, _, _, .force c r v, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨hv, hs⟩, hw⟩ := h
    exact .force (checkV_sound hsig hst (okV_sound v hv) hs hw)
  | _, _, _, _, _, .fn pc fs vs cs r b, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨⟨⟨hi, hcs⟩, hw⟩, hb⟩, hwd⟩ := h
    exact .fn pc (inclb_iff.mp hi) ((cwfs_iff _ _ _).mp hcs) ((cwf_iff _ _ _).mp hw)
      ((wideC_iff.mp hwd).cast (okC_sound b hb))
  | _, _, _, _, _, .app fs ts rs r f vs cs, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨⟨⟨hf, hw⟩, he⟩, hvs⟩, hcs⟩ := h
    exact .app ((wideC_iff.mp hw).cast (okC_sound f hf)) (effInclb_iff.mp he) (checkVs_sound vs ts hvs)
      (checkCs_sound cs rs hcs)
  | _, _, _, _, _, .global f refs caps, h => by
    simp only [okC, Bool.and_eq_true, memb_iff, decide_eq_true_eq] at h
    obtain ⟨⟨⟨⟨hf, hr⟩, hc⟩, hi⟩, hw⟩ := h
    exact .global hf hr (checkVs_sound caps _ hc) (inclb_iff.mp hi) ((cwf_iff _ _ _).mp hw)
  | _, _, _, _, _, .bundle fs, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq] at h
    exact .bundle (okFields_sound fs h.1) h.2
  | _, _, _, _, _, .bundleApp ts r c tag, h => by
    simp only [okC, Bool.and_eq_true, memb_iff] at h
    obtain ⟨⟨hc, hw⟩, hm⟩ := h
    exact .bundleApp ((wideC_iff.mp hw).cast (okC_sound c hc)) hm
  | _, _, _, _, _, .matchE t r v cs, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨⟨⟨hv, hs⟩, hw⟩, hcov⟩, hcs⟩ := h
    exact .matchE (checkV_sound hsig hst (okV_sound v hv) hs hw) ((exhaustive_iff _ _).mpr hcov)
      (okCases_sound cs hcs)
  | _, _, _, _, _, .dup t v b, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨⟨hv, hs⟩, hw⟩, hb⟩ := h
    exact .dup (checkV_sound hsig hst (okV_sound v hv) hs hw) (okC_sound b hb)
  | _, _, _, _, _, .drop v, h => by
    simp only [okC] at h
    exact .drop (okV_sound v h)
  | _, _, _, _, _, .handler r caps cs, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq] at h
    obtain ⟨⟨⟨hw, hn⟩, hshape⟩, hcs⟩ := h
    obtain ⟨⟨h1, h2, h3⟩, h5⟩ := clausesShape_iff.mp hshape
    obtain ⟨L, h4⟩ := okClauses_sound cs hcs
    exact .handler ((vwf_iff _ _ _).mp hw) hn
      (.mk L h1 h2 h3 (fun cap op o b _ ho hm l hl hls => h4 cap op o b ho hm l hl hls) h5)
  | s, A, Γ, Δ, es, .withE r l0 bs b, h => by
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, Bool.not_eq_true', memb_eq_false] at h
    obtain ⟨⟨⟨⟨⟨hw, hn⟩, hbs⟩, hfresh⟩, hb⟩, hwd⟩ := h
    have hb' := (wideC_iff.mp hwd).cast (okC_sound b hb)
    refine .withE (ctxLabels s A Γ Δ es ++ b.erase.labels) ((vwf_iff _ _ _).mp hw) hn (okBindings_sound bs hbs)
      fun l hl _ => ?_
    exact with_transport hsig hst ((vwf_iff _ _ _).mp hw) hb' (AComp.erase_frameFree b) hfresh hl
  | _, _, _, _, _, .perform ref o c op vs, h => by
    simp only [okC, Bool.and_eq_true] at h
    obtain ⟨⟨⟨⟨⟨hc, hs⟩, hw⟩, ho⟩, hvs⟩, hr⟩ := h
    exact .perform (checkV_sound hsig hst (okV_sound c hc) hs hw) (opAt_iff.mp ho) (checkVs_sound vs _ hvs)
      ((vwf_iff _ _ _).mp hr)
  | _, A, _, _, _, .abortAt l t v, h => by
    simp only [okC] at h
    split at h
    · rename_i r hl
      simp only [Bool.and_eq_true, memb_iff] at h
      obtain ⟨⟨⟨hm, hv⟩, hs⟩, hw⟩ := h
      exact .abortAt hl hm (checkV_sound hsig hst (okV_sound v hv) hs hw)
    · cases h
theorem checkCs_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext}
    (cs : List AComp) (rs : List CTy), checkCs sig s A Γ Δ cs rs = true → CompsTy sig s A Γ Δ (AComps.erase cs) rs
  | _, _, _, _, [], [], _ => .nil
  | _, _, _, _, c :: cs, r :: rs, h => by
    simp only [checkCs, Bool.and_eq_true] at h
    obtain ⟨⟨hc, hw⟩, hcs⟩ := h
    exact .cons ((wideC_iff.mp hw).cast (okC_sound c hc)) (checkCs_sound cs rs hcs)
  | _, _, _, _, [], _ :: _, h | _, _, _, _, _ :: _, [], h => by simp [checkCs] at h
theorem okFields_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext} {es : EffectSet}
    (fs : List AField), okFields sig s A Γ Δ es fs = true →
      FieldsTy sig s A Γ Δ es (AFields.erase fs) (AFields.types fs)
  | _, _, _, _, _, [], _ => .nil
  | _, _, _, _, _, .mk _ r c :: fs, h => by
    simp only [okFields, Bool.and_eq_true] at h
    obtain ⟨⟨hc, hw⟩, hfs⟩ := h
    exact .cons ((wideC_iff.mp hw).cast (okC_sound c hc)) (okFields_sound fs hfs)
theorem okCases_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext} {es : EffectSet}
    {t : VTy} {r : CTy} (cs : List ACase), okCases sig s A Γ Δ es t r cs = true →
      CasesTy sig s A Γ Δ es t (ACases.erase cs) r
  | _, _, _, _, _, _, _, [], _ => .nil
  | _, _, _, _, _, _, _, .mk p b :: cs, h => by
    simp only [okCases, Bool.and_eq_true] at h
    obtain ⟨⟨⟨hp, hb⟩, hw⟩, hcs⟩ := h
    exact .cons (casePattern?_iff.mp hp) ((wideC_iff.mp hw).cast (okC_sound b hb)) (okCases_sound cs hcs)
theorem okClauses_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext} {es : EffectSet}
    {r : VTy} (cs : List AClause), okClauses sig s A Γ Δ es r cs = true →
      ∃ L : List Nat, ∀ cap op o b, OperationAt sig cap op o → Clause.mk cap op o.params b ∈ AClauses.erase cs →
        ∀ l, l ∉ L → l ∉ Scope.labels s →
          CompTy sig (.abort l :: s) ((l, r) :: A) (o.params ++ Γ) Δ es (b.labelAbort l) (.ret o.result)
  | _, _, _, _, _, _, [], _ => ⟨[], fun _ _ _ _ _ hm => by cases hm⟩
  | s, A, Γ, Δ, es, r, .mk cap op ts l0 b :: cs, h => by
    simp only [okClauses, Bool.and_eq_true, Bool.not_eq_true', memb_eq_false, List.all_eq_true,
      Bool.or_eq_true, decide_eq_true_eq, Bool.not_eq_true', decide_eq_false_iff_not] at h
    obtain ⟨⟨hfresh, hops⟩, hcs⟩ := h
    obtain ⟨L, hL⟩ := okClauses_sound cs hcs
    refine ⟨ctxLabels s A Γ Δ es ++ r.labels ++ (b.erase.unlabel l0).labels ++ L, ?_⟩
    intro cap' op' o b' ho hm l hl hls
    simp only [List.mem_append, not_or] at hl
    simp only [AClauses.erase, List.mem_cons] at hm
    rcases hm with he | hm
    · simp only [Clause.mk.injEq] at he
      obtain ⟨rfl, rfl, hts, rfl⟩ := he
      obtain ⟨d, hd, hdn, hod, hon⟩ := ho
      have hok := hops d hd
      rcases hok with hn | hok
      · exact absurd hdn hn
      · rcases hok o hod with hno | ⟨hb, hwd⟩
        · simp only [Bool.not_eq_true', Bool.and_eq_false_iff, decide_eq_false_iff_not] at hno
          rcases hno with hno | hno
          · exact absurd hon hno
          · exact absurd hts hno
        · have hty := (wideC_iff.mp hwd).cast (okC_sound b hb)
          have hcl := op_closed hsig hst ⟨d, hd, hdn, hod, hon⟩
          have hst' : (b.erase.unlabel l0).labelAbort l0 = b.erase :=
            Comp.labelAbort_unlabel _ l0 (CompTy.stable l0 hty)
          rw [← hst'] at hty
          exact clause_transport hsig hst hcl.1 hcl.2 hty (by rw [hst']; exact AComp.erase_frameFree b)
            (by simpa only [List.mem_append, not_or] using hfresh) (by simp only [List.mem_append, not_or]; exact hl.1)
    · exact hL _ _ _ _ ho hm l hl.2 hls
theorem okBindings_sound : ∀ {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext} {es : EffectSet}
    {r : VTy} (bs : List ABinding), okBindings sig s A Γ Δ es r bs = true →
      BlockHandlersIndependent sig s A Γ Δ es r (ABindings.erase bs)
  | _, _, _, _, _, _, [], _ => .nil
  | _, _, _, _, _, _, .mk ns hd :: bs, h => by
    simp only [okBindings, Bool.and_eq_true] at h
    obtain ⟨⟨hh, hw⟩, hbs⟩ := h
    exact .cons ((wideC_iff.mp hw).cast (okC_sound hd hh)) (okBindings_sound bs hbs)
end
end

end Lumo.Soundness.Unified
