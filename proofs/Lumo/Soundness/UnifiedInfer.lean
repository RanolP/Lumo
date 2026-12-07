import Lumo.Soundness.UnifiedCheckerComplete
import Lumo.Soundness.UnifiedLattice
import Lumo.Soundness.UnifiedPatterns

set_option linter.unusedSimpArgs false
set_option linter.unusedSectionVars false

/-! Type inference for unannotated LTIR. `inferC` builds the annotated term that the checker
`okC` accepts: it picks each locality (thunk and function captures, handler scopes) as the
shortest suffix of the scope that works, binds each variable at the principal type of what
it binds, and joins match branches. `infer` returns a term only when `okC` accepts it, so it
is sound by `okC_sound`. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/-- The suffixes of a scope, shortest first. -/
def Scope.tailsUp : Scope → List Scope
  | [] => [[]]
  | r :: s => Scope.tailsUp s ++ [r :: s]

/-- The longest of a list of suffixes of one scope: the innermost locality. -/
def Scope.longest : List Scope → Scope
  | [] => []
  | m :: ms => let n := Scope.longest ms; if n.length ≤ m.length then m else n

/-- The capability a value type stands for: `some none` for `bot_v`, which is no capability. -/
def VTy.capOf : VTy → Option (Option CapRef)
  | .cap c => some (some c)
  | .bot_v => some none
  | .union a b => match a.capOf, b.capOf with
    | some none, x => x
    | x, some none => x
    | some (some c), some (some d) => if c = d then some (some c) else none
    | _, _ => none
  | _ => none

/-- The recursive type a value type unrolls: `bot_v` unrolls to `bot_v`. -/
def VTy.muOf : VTy → Option (String × VTy)
  | .mu x t => some (x, t)
  | .bot_v => some ("", .bot_v)
  | .union a b => match a.muOf, b.muOf with
    | some (x, t), some (y, u) =>
      if (x, t) = ("", .bot_v) then some (y, u)
      else if (y, u) = ("", .bot_v) ∨ (x, t) = (y, u) then some (x, t) else none
    | _, _ => none
  | _ => none

/-- The computation a value type forces: `bot_v` forces nothing that runs. -/
def VTy.thunkOf : VTy → Option CTy
  | .thunk r => some r
  | .bot_v => some .bot_c
  | .union a b => match a.thunkOf, b.thunkOf with
    | some r, some q => joinC r q
    | _, _ => none
  | _ => none

/-- The value a computation type returns: `bot_c` returns nothing. -/
def CTy.retOf : CTy → Option VTy
  | .ret t => some t
  | .bot_c => some .bot_v
  | _ => none

/-- The locality a computation reaches: a global result reaches the global locality. -/
def AComp.effLoc (a : AComp) : Scope := if a.ty.global then [] else a.loc

def joinAll : List CTy → Option CTy
  | [] => some .bot_c
  | r :: rs => (joinAll rs).bind (joinC r)

def findOp (sig : Signature) (cap op : String) : Option Operation :=
  (sig.capabilities.find? (·.name = cap)).bind fun d => d.operations.find? (·.name = op)

def findClauseOp (sig : Signature) (cap op : String) (ts : List VTy) : Option Operation :=
  (findOp sig cap op).bind fun o => if o.params = ts then some o else none

def Clause.cap : Clause → String
  | .mk cap _ _ _ => cap

def AFields.comps : List AField → List AComp
  | [] => []
  | .mk _ _ c :: fs => c :: AFields.comps fs

def ACases.comps : List ACase → List AComp
  | [] => []
  | .mk _ c :: cs => c :: ACases.comps cs

def ABindings.handlers : List ABinding → List AComp
  | [] => []
  | .mk _ h :: bs => h :: ABindings.handlers bs

/-- Rename aborts to a clause boundary when there is one. -/
def Comp.labelAbortOpt : Option Nat → Comp → Comp
  | none, c => c
  | some l, c => c.labelAbort l

mutual
def inferV (sig : Signature) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → Val → Option AVal
  | _, _, Γ, _, .var i => match Γ[i]? with
    | some (t, m) => some (.var i t (if t.plain then [] else m))
    | none => none
  | _, _, _, _, .tag n => some (.tag n)
  | s, A, Γ, Δ, .tuple vs => (inferVs sig ab s A Γ Δ vs).map fun avs =>
      .tuple (Scope.longest (avs.map AVal.loc)) avs
  | s, A, Γ, Δ, .thunk b => (Scope.tailsUp s).findSome? fun m =>
      (inferC sig ab m (restrictb A m) Γ Δ (Scope.capabilities m) b).bind fun a =>
        let cand := AVal.thunk m a.ty a
        if okV sig s A Γ Δ cand then some cand else none
  | s, A, Γ, Δ, .roll x t w => (inferV sig ab s A Γ Δ w).bind fun aw =>
      ((Scope.tailsUp s).find? fun m => vwf m [] (.mu x t)).map fun mt =>
        .roll x t (Scope.longest [aw.loc, mt]) aw
  | s, A, Γ, Δ, .unroll w => (inferV sig ab s A Γ Δ w).bind fun aw =>
      aw.ty.muOf.map fun (x, t) => .unroll x t aw.loc aw
  | s, _, _, _, .cap l a c =>
      ((Scope.tailsUp s).find? fun m => memb (Resource.capability (.local l a c)) m).map
        (.cap l a c)
def inferVs (sig : Signature) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → List Val → Option (List AVal)
  | _, _, _, _, [] => some []
  | s, A, Γ, Δ, v :: vs => (inferV sig ab s A Γ Δ v).bind fun a =>
      (inferVs sig ab s A Γ Δ vs).map (a :: ·)
def inferC (sig : Signature) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → Comp → Option AComp
  | _, _, _, Δ, _, .var i => match Δ[i]? with
    | some (sc, r) => some (.var i r sc)
    | none => none
  | s, A, Γ, Δ, _, .ret v => (inferV sig ab s A Γ Δ v).map .ret
  | s, A, Γ, Δ, es, .letE c b => (inferC sig ab s A Γ Δ es c).bind fun ac =>
      ac.ty.retOf.bind fun t =>
        (inferC sig ab s A ((t, ac.effLoc) :: Γ) Δ es b).map fun ab' => .letE t ac.effLoc ac ab'
  | s, A, Γ, Δ, _, .force v => (inferV sig ab s A Γ Δ v).bind fun av =>
      av.ty.thunkOf.map fun r => .force r av.loc av
  | s, A, Γ, Δ, es, .fn fs vs cs b => (Scope.tailsUp s).findSome? fun m =>
      (inferC sig ab (.call 0 :: Scope.shift m) (shiftAbortEnv (restrictb A m)) (enterValues m vs Γ)
        (enterContext m cs Δ) fs b).bind fun a =>
        let cand := AComp.fn m fs vs cs a.ty a
        if okC sig s A Γ Δ es cand then some cand else none
  | s, A, Γ, Δ, es, .app f vs cs => (inferC sig ab s A Γ Δ es f).bind fun af =>
      (inferVs sig ab s A Γ Δ vs).bind fun avs =>
        match af.ty with
        | .fn fs ts rs r => (inferArgsAt sig ab s A Γ Δ cs rs).map fun acs =>
            .app fs ts rs r af.loc af avs acs
        | .bot_c => (inferArgs sig ab s A Γ Δ cs).map fun acs =>
            .app [] (avs.map AVal.ty) (acs.map AComp.ty) .bot_c
              af.loc af avs acs
        | _ => none
  | s, A, Γ, Δ, _, .global n caps => (sig.functions.find? (·.name = n)).bind fun f =>
      (inferVs sig ab s A Γ Δ caps).bind fun acs =>
        ((acs.map fun a : AVal => a.ty.capOf).mapM id).map fun ks =>
          if ks.all Option.isSome then .global f (ks.filterMap id) (Scope.longest (acs.map AVal.loc)) acs
          else .globalBot f (ks.map fun k => match k with | some c => .cap c | none => .bot_v) acs
  | s, A, Γ, Δ, es, .bundle fs => (inferFields sig ab s A Γ Δ es fs).map fun afs =>
      .bundle (Scope.longest (AFields.comps afs |>.map AComp.effLoc)) afs
  | s, A, Γ, Δ, es, .bundleApp c tag => (inferC sig ab s A Γ Δ es c).bind fun ac =>
      match ac.ty with
      | .bundle ts => (ts.lookup tag).map fun r => .bundleApp ts r ac.loc ac tag
      | .bot_c => some (.bundleApp [(tag, .bot_c)] .bot_c ac.loc ac tag)
      | _ => none
  | s, A, Γ, Δ, es, .matchE v bs => (inferV sig ab s A Γ Δ v).bind fun av =>
      (inferCases sig ab s A Γ Δ es av.ty av.loc bs).bind fun acs =>
        (joinAll (ACases.comps acs |>.map AComp.ty)).map fun r =>
          .matchE av.ty av.loc r (Scope.longest (ACases.comps acs |>.map AComp.effLoc)) av acs
  | s, A, Γ, Δ, es, .dup v b => (inferV sig ab s A Γ Δ v).bind fun av =>
      (inferC sig ab s A ((av.ty, av.loc) :: Γ) Δ es b).map fun ab' => .dup av.ty av.loc av ab'
  | s, A, Γ, Δ, _, .drop v => (inferV sig ab s A Γ Δ v).map .drop
  | s, A, Γ, Δ, es, .handler r cs => (Scope.tailsUp s).findSome? fun m =>
      (inferClauses sig m (restrictb A m) Γ Δ es r cs).bind fun acs =>
        let cand := AComp.handler r (cs.map Clause.cap).eraseDups m acs
        if okC sig s A Γ Δ es cand then some cand else none
  | s, A, Γ, Δ, es, .withE bs b => (inferBindings sig ab s A Γ Δ es bs).bind fun abs =>
      let ns := Bindings.names bs
      let l := freshLabel (checkLabels s A Γ Δ es ++ b.labels)
      let s' := capScope l ns ++ s
      (inferC sig ab s' A ((capTypes l ns).map (·, s') ++ Γ) Δ (capRefs l ns ++ es) b).bind fun ab' =>
        let hr := (ABindings.handlers abs).findSome? fun h => match h.ty with
          | .handler r _ => some r
          | _ => none
        (hr.orElse fun _ => ab'.ty.retOf).map fun r =>
          .withE r (Scope.longest (ab'.effLoc :: (ABindings.handlers abs).map AComp.effLoc)) l abs ab'
  | s, A, Γ, Δ, _, .perform v op vs => (inferV sig ab s A Γ Δ v).bind fun av =>
      (inferVs sig ab s A Γ Δ vs).bind fun avs =>
        av.ty.capOf.bind fun k => match k with
          | some ref => (findOp sig ref.cap op).map fun o => .perform ref o av.loc av op avs
          | none => some (.performBot av op avs)
  | s, A, Γ, Δ, _, .abort w => ab.bind fun l => (inferV sig ab s A Γ Δ w).map fun aw =>
      .abortAt l aw.loc aw
  | s, A, Γ, Δ, _, .abortAt l w => (inferV sig ab s A Γ Δ w).map fun aw => .abortAt l aw.loc aw
  | _, _, _, _, _, .frame _ _ _ _ => none
/-- Computation arguments checked against known parameter types, each under its own effects. -/
def inferArgsAt (sig : Signature) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → List Comp → List CTy → Option (List AComp)
  | _, _, _, _, [], [] => some []
  | s, A, Γ, Δ, c :: cs, r :: rs => (inferC sig ab s A Γ Δ r.effects c).bind fun a =>
      (inferArgsAt sig ab s A Γ Δ cs rs).map (a :: ·)
  | _, _, _, _, _, _ => none
/-- Computation arguments of a callee that never runs: each is typed at its own inferred type,
under that type's effects (first inferred under every capability in scope). -/
def inferArgs (sig : Signature) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → List Comp → Option (List AComp)
  | _, _, _, _, [] => some []
  | s, A, Γ, Δ, c :: cs => (inferC sig ab s A Γ Δ (Scope.capabilities s) c).bind fun a =>
      (inferC sig ab s A Γ Δ a.ty.effects c).bind fun a' =>
        (inferArgs sig ab s A Γ Δ cs).map (a' :: ·)
def inferFields (sig : Signature) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → List (String × Comp) →
      Option (List AField)
  | _, _, _, _, _, [] => some []
  | s, A, Γ, Δ, es, (tag, c) :: fs => (inferC sig ab s A Γ Δ es c).bind fun a =>
      (inferFields sig ab s A Γ Δ es fs).map (.mk tag a.ty a :: ·)
def inferCases (sig : Signature) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → VTy → Scope →
      List (Pat × Comp) → Option (List ACase)
  | _, _, _, _, _, _, _, [] => some []
  | s, A, Γ, Δ, es, t, mv, (p, b) :: bs =>
      (inferC sig ab s A ((patternBindings p t).map (·, mv) ++ Γ) Δ es b).bind fun a =>
        (inferCases sig ab s A Γ Δ es t mv bs).map (.mk p a :: ·)
/-- Clauses in the handler's scope `s`. Each body is inferred at a fresh boundary, where its
aborts land. -/
def inferClauses (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → VTy → List Clause →
      Option (List AClause)
  | _, _, _, _, _, _, [] => some []
  | s, A, Γ, Δ, es, r, .mk cap op ts b :: cs => (findClauseOp sig cap op ts).bind fun o =>
      let l := freshLabel (checkLabels s A Γ Δ es ++ r.labels ++ b.labels)
      (inferC sig (some l) (.abort l :: s) ((l, (r, s)) :: A) (o.params.map (·, .abort l :: s) ++ Γ) Δ es
        b).bind fun a => (inferClauses sig s A Γ Δ es r cs).map (.mk cap op ts l a :: ·)
def inferBindings (sig : Signature) (ab : Option Nat) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → List Binding →
      Option (List ABinding)
  | _, _, _, _, _, [] => some []
  | s, A, Γ, Δ, es, .mk ns h :: bs => (inferC sig ab s A Γ Δ es h).bind fun a =>
      (inferBindings sig ab s A Γ Δ es bs).map (.mk ns a :: ·)
end

/-- Inference: the annotated term, when the checker accepts it. -/
def infer (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext)
    (es : EffectSet) (c : Comp) : Option AComp :=
  (inferC sig none s A Γ Δ es c).filter fun a => okC sig s A Γ Δ es a


/-! The inferred term erases to the input, with aborts renamed to the clause boundary. -/

def Val.labelOpt : Option Nat → Val → Val
  | none, v => v
  | some l, v => v.labelAbort l
def Vals.labelOpt : Option Nat → List Val → List Val
  | none, v => v
  | some l, v => Vals.labelAbort l v
def Comp.labelOpt : Option Nat → Comp → Comp
  | none, v => v
  | some l, v => v.labelAbort l
def Comps.labelOpt : Option Nat → List Comp → List Comp
  | none, v => v
  | some l, v => Comps.labelAbort l v
def Fields.labelOpt : Option Nat → List (String × Comp) → List (String × Comp)
  | none, v => v
  | some l, v => Fields.labelAbort l v
def Cases.labelOpt : Option Nat → List (Pat × Comp) → List (Pat × Comp)
  | none, v => v
  | some l, v => Cases.labelAbort l v
def Bindings.labelOpt : Option Nat → List Binding → List Binding
  | none, v => v
  | some l, v => Bindings.labelAbort l v

macro "erase_close" : tactic => `(tactic| (cases ‹Option Nat› <;> simp_all [Val.labelOpt, Vals.labelOpt,
  Comp.labelOpt, Comps.labelOpt, Fields.labelOpt, Cases.labelOpt, Bindings.labelOpt, Val.labelAbort,
  Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort,
  Bindings.labelAbort, AVal.erase, AVals.erase, AComp.erase, AComps.erase, AFields.erase, ACases.erase,
  ABindings.erase]))

section
variable {sig : Signature}

mutual
theorem inferV_erase : ∀ {ab s A Γ Δ} (v : Val) {a : AVal}, inferV sig ab s A Γ Δ v = some a →
    a.erase = Val.labelOpt ab v
  | _, _, _, Γ, _, .var i, a, h => by
    simp only [inferV] at h
    split at h
    · cases h; erase_close
    · cases h
  | _, _, _, _, _, .tag _, _, h => by simp only [inferV, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, .tuple vs, _, h => by
    simp only [inferV, Option.map_eq_some_iff] at h
    obtain ⟨avs, h1, rfl⟩ := h
    have := inferVs_erase vs h1
    erase_close
  | _, _, _, _, _, .thunk b, _, h => by
    simp only [inferV] at h
    obtain ⟨m, -, h⟩ := List.exists_of_findSome?_eq_some h
    obtain ⟨ac, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    split at h2
    · cases h2
      have := inferC_erase b h1
      erase_close
    · cases h2
  | _, _, _, _, _, .roll x t w, _, h => by
    simp only [inferV] at h
    obtain ⟨aw, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferV_erase w h1
    erase_close
  | _, _, _, _, _, .unroll w, _, h => by
    simp only [inferV] at h
    obtain ⟨aw, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferV_erase w h1
    erase_close
  | _, _, _, _, _, .cap _ _ _, _, h => by
    simp only [inferV] at h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h
    erase_close
theorem inferVs_erase : ∀ {ab s A Γ Δ} (vs : List Val) {as : List AVal}, inferVs sig ab s A Γ Δ vs = some as →
    AVals.erase as = Vals.labelOpt ab vs
  | _, _, _, _, _, [], _, h => by simp only [inferVs, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, v :: vs, _, h => by
    simp only [inferVs] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferV_erase v h1
    have e2 := inferVs_erase vs h3
    erase_close
theorem inferC_erase : ∀ {ab s A Γ Δ es} (c : Comp) {a : AComp}, inferC sig ab s A Γ Δ es c = some a →
    a.erase = Comp.labelOpt ab c
  | _, _, _, _, Δ, _, .var i, _, h => by
    simp only [inferC] at h
    split at h
    · cases h; erase_close
    · cases h
  | _, _, _, _, _, _, .ret v, _, h => by
    simp only [inferC] at h
    obtain ⟨_, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    have := inferV_erase v h1
    erase_close
  | _, _, _, _, _, _, .letE c b, _, h => by
    simp only [inferC] at h
    obtain ⟨ac, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨t, -, h3⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨ab', h4, rfl⟩ := Option.map_eq_some_iff.mp h3
    have e1 := inferC_erase c h1
    have e2 := inferC_erase b h4
    erase_close
  | _, _, _, _, _, _, .force v, _, h => by
    simp only [inferC] at h
    obtain ⟨av, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferV_erase v h1
    erase_close
  | _, _, _, _, _, _, .fn fs vs cs b, _, h => by
    simp only [inferC] at h
    obtain ⟨m, -, h⟩ := List.exists_of_findSome?_eq_some h
    obtain ⟨ac, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    split at h2
    · cases h2
      have := inferC_erase b h1
      erase_close
    · cases h2
  | _, _, _, _, _, _, .app f vs cs, _, h => by
    simp only [inferC] at h
    obtain ⟨af, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨avs, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    have e1 := inferC_erase f h1
    have e2 := inferVs_erase vs h3
    split at h4
    · obtain ⟨acs, h5, rfl⟩ := Option.map_eq_some_iff.mp h4
      have e3 := inferArgsAt_erase cs _ h5
      erase_close
    · obtain ⟨acs, h5, rfl⟩ := Option.map_eq_some_iff.mp h4
      have e3 := inferArgs_erase cs h5
      erase_close
    · cases h4
  | _, _, _, _, _, _, .global n caps, _, h => by
    simp only [inferC] at h
    obtain ⟨f, hf, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨acs, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨ks, -, rfl⟩ := Option.map_eq_some_iff.mp h4
    have hn := List.find?_some hf
    simp only [decide_eq_true_eq] at hn
    have e := inferVs_erase caps h3
    split <;> erase_close
  | _, _, _, _, _, _, .bundle fs, _, h => by
    simp only [inferC] at h
    obtain ⟨afs, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    have := inferFields_erase fs h1
    erase_close
  | _, _, _, _, _, _, .bundleApp c tag, _, h => by
    simp only [inferC] at h
    obtain ⟨ac, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    have := inferC_erase c h1
    split at h2
    · obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h2
      erase_close
    · cases h2; erase_close
    · cases h2
  | _, _, _, _, _, _, .matchE v bs, _, h => by
    simp only [inferC] at h
    obtain ⟨av, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨acs, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h4
    have e1 := inferV_erase v h1
    have e2 := inferCases_erase bs h3
    erase_close
  | _, _, _, _, _, _, .dup v b, _, h => by
    simp only [inferC] at h
    obtain ⟨av, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨ab', h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferV_erase v h1
    have e2 := inferC_erase b h3
    erase_close
  | _, _, _, _, _, _, .drop v, _, h => by
    simp only [inferC] at h
    obtain ⟨_, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    have := inferV_erase v h1
    erase_close
  | _, _, _, _, _, _, .handler r cs, _, h => by
    simp only [inferC] at h
    obtain ⟨m, -, h⟩ := List.exists_of_findSome?_eq_some h
    obtain ⟨acs, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    split at h2
    · cases h2
      have := inferClauses_erase cs h1
      erase_close
    · cases h2
  | _, _, _, _, _, _, .withE bs b, _, h => by
    simp only [inferC] at h
    obtain ⟨abs, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨ab', h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h4
    have e1 := inferBindings_erase bs h1
    have e2 := inferC_erase b h3
    erase_close
  | _, _, _, _, _, _, .perform v op vs, _, h => by
    simp only [inferC] at h
    obtain ⟨av, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨avs, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨k, -, h5⟩ := Option.bind_eq_some_iff.mp h4
    have e1 := inferV_erase v h1
    have e2 := inferVs_erase vs h3
    split at h5
    · obtain ⟨_, -, rfl⟩ := Option.map_eq_some_iff.mp h5
      erase_close
    · cases h5; erase_close
  | ab, _, _, _, _, _, .abort w, _, h => by
    simp only [inferC] at h
    obtain ⟨l, rfl, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨aw, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have := inferV_erase w h3
    simp_all [Val.labelOpt, Comp.labelOpt, Comp.labelAbort, AComp.erase]
  | _, _, _, _, _, _, .abortAt l w, _, h => by
    simp only [inferC] at h
    obtain ⟨aw, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    have := inferV_erase w h1
    erase_close
  | _, _, _, _, _, _, .frame _ _ _ _, _, h => by simp only [inferC, reduceCtorEq] at h
theorem inferArgsAt_erase : ∀ {ab s A Γ Δ} (cs : List Comp) (rs : List CTy) {as : List AComp},
    inferArgsAt sig ab s A Γ Δ cs rs = some as → AComps.erase as = Comps.labelOpt ab cs
  | _, _, _, _, _, [], [], _, h => by simp only [inferArgsAt, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, c :: cs, r :: rs, _, h => by
    simp only [inferArgsAt] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferC_erase c h1
    have e2 := inferArgsAt_erase cs rs h3
    erase_close
  | _, _, _, _, _, [], _ :: _, _, h | _, _, _, _, _, _ :: _, [], _, h => by
    simp only [inferArgsAt, reduceCtorEq] at h
theorem inferArgs_erase : ∀ {ab s A Γ Δ} (cs : List Comp) {as : List AComp},
    inferArgs sig ab s A Γ Δ cs = some as → AComps.erase as = Comps.labelOpt ab cs
  | _, _, _, _, _, [], _, h => by simp only [inferArgs, Option.some.injEq] at h; subst h; erase_close
  | ab, _, _, _, _, c :: cs, _, h => by
    simp only [inferArgs] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨a', h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨as, h5, rfl⟩ := Option.map_eq_some_iff.mp h4
    have e2 := inferArgs_erase cs h5
    have e1 := inferC_erase c h3
    erase_close
theorem inferFields_erase : ∀ {ab s A Γ Δ es} (fs : List (String × Comp)) {as : List AField},
    inferFields sig ab s A Γ Δ es fs = some as → AFields.erase as = Fields.labelOpt ab fs
  | _, _, _, _, _, _, [], _, h => by simp only [inferFields, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, (tag, c) :: fs, _, h => by
    simp only [inferFields] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferC_erase c h1
    have e2 := inferFields_erase fs h3
    erase_close
theorem inferCases_erase : ∀ {ab s A Γ Δ es t mv} (bs : List (Pat × Comp)) {as : List ACase},
    inferCases sig ab s A Γ Δ es t mv bs = some as → ACases.erase as = Cases.labelOpt ab bs
  | _, _, _, _, _, _, _, _, [], _, h => by simp only [inferCases, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, _, _, (p, b) :: bs, _, h => by
    simp only [inferCases] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferC_erase b h1
    have e2 := inferCases_erase bs h3
    erase_close
theorem inferClauses_erase : ∀ {s A Γ Δ es r} (cs : List Clause) {as : List AClause},
    inferClauses sig s A Γ Δ es r cs = some as → AClauses.erase as = cs
  | _, _, _, _, _, _, [], _, h => by simp only [inferClauses, Option.some.injEq] at h; subst h; rfl
  | s, A, Γ, Δ, es, r, .mk cap op ts b :: cs, _, h => by
    simp only [inferClauses] at h
    obtain ⟨o, -, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨a, h3, h4⟩ := Option.bind_eq_some_iff.mp h2
    obtain ⟨as, h5, rfl⟩ := Option.map_eq_some_iff.mp h4
    have e1 := inferC_erase b h3
    have e2 := inferClauses_erase cs h5
    have hl := freshLabel_not_mem (checkLabels s A Γ Δ es ++ r.labels ++ b.labels)
    simp only [List.mem_append, not_or] at hl
    simp only [Comp.labelOpt] at e1
    simp only [AClauses.erase, e1, e2, Comp.unlabel_labelAbort b _ hl.2]
theorem inferBindings_erase : ∀ {ab s A Γ Δ es} (bs : List Binding) {as : List ABinding},
    inferBindings sig ab s A Γ Δ es bs = some as → ABindings.erase as = Bindings.labelOpt ab bs
  | _, _, _, _, _, _, [], _, h => by simp only [inferBindings, Option.some.injEq] at h; subst h; erase_close
  | _, _, _, _, _, _, .mk ns hd :: bs, _, h => by
    simp only [inferBindings] at h
    obtain ⟨a, h1, h2⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨as, h3, rfl⟩ := Option.map_eq_some_iff.mp h2
    have e1 := inferC_erase hd h1
    have e2 := inferBindings_erase bs h3
    erase_close
end

/-- Inference is sound: what it returns erases to the input and is typed at its head type. -/
theorem infer_sound (hsig : sig.WellFormed) (hst : SigFormed sig)
    (h : infer sig s A Γ Δ es c = some a) :
    a.erase = c ∧ CompTy sig s A Γ Δ es c a.ty a.loc := by
  simp only [infer, Option.filter_eq_some_iff] at h
  obtain ⟨h1, h2⟩ := h
  have he : a.erase = c := inferC_erase c h1
  exact ⟨he, he ▸ okC_sound hsig hst a h2⟩

end

/-! Examples, checked by the kernel. -/

example : (infer ⟨[], []⟩ [] [] [] [] [] (.matchE (.tag "a")
    [(.tag "a", .ret (.tag "x")), (.tag "b", .ret (.tag "y"))])).map AComp.ty =
    some (.ret (.union (.tag "x") (.tag "y"))) := by decide +kernel
example : (infer ⟨[], []⟩ [] [] [] [] [] (.force (.thunk (.ret (.tag "a"))))).map AComp.ty =
    some (.ret (.tag "a")) := by decide +kernel
/- Dead code eliminating `bot_v` has the principal type `bot_c`. -/
example : (infer ⟨[], []⟩ [] [] [] [] [] (.fn [] [.bot_v] [] (.force (.var 0)))).map AComp.ty =
    some (.fn [] [.bot_v] [] .bot_c) := by decide +kernel

end Lumo.Soundness.Unified
