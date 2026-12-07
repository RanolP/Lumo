import Lumo.Soundness.Unified

namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/- Mutual induction over value and computation typing with explicit motives for the two
main judgments; the other judgments get `True`. Every case is a named goal (`vthunk`, `cfn`,
…). The `induction` tactic is avoided: it miscounts the fields of same-named constructors
(`cons`, `nil`) across the mutual block. -/
set_option hygiene false in
macro "comp_rec " m1:term:max m2:term:max h:term:max : tactic => `(tactic|
  refine CompTy.rec (motive_1 := $m1) (motive_2 := $m2)
    (motive_3 := fun _ _ _ _ _ _ _ _ => True) (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ _ => True) (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?vvar ?vtag ?vcap ?vtuple ?vthunk ?vroll ?vunroll ?vsub ?vplain ?cvar ?cret ?clet ?cforce ?cfn ?capp ?cglobal ?cbundle ?cbapp ?cmatch ?cdup ?cdrop ?chandler ?cwith ?cabort ?cperform ?cframe ?csub ?ceff ?cplain ?cpbot ?cgbot ?cbot ?vsnil ?vscons ?csnil ?cscons ?fnil ?fcons ?knil ?kcons ?clmk ?bbody ?bbind ?frm $h)

set_option hygiene false in
macro "val_rec " m1:term:max m2:term:max h:term:max : tactic => `(tactic|
  refine ValTy.rec (motive_1 := $m1) (motive_2 := $m2)
    (motive_3 := fun _ _ _ _ _ _ _ _ => True) (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ _ => True) (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?vvar ?vtag ?vcap ?vtuple ?vthunk ?vroll ?vunroll ?vsub ?vplain ?cvar ?cret ?clet ?cforce ?cfn ?capp ?cglobal ?cbundle ?cbapp ?cmatch ?cdup ?cdrop ?chandler ?cwith ?cabort ?cperform ?cframe ?csub ?ceff ?cplain ?cpbot ?cgbot ?cbot ?vsnil ?vscons ?csnil ?cscons ?fnil ?fcons ?knil ?kcons ?clmk ?bbody ?bbind ?frm $h)

theorem included_nil {α : Type} {xs : List α} (h : Included xs []) : xs = [] :=
  List.eq_nil_iff_forall_not_mem.mpr fun x hx => List.not_mem_nil (h x hx)

theorem subC_effects (h : SubC a b) : Included a.effects b.effects := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals simp_all [CTy.effects, Effects.Included]
  all_goals grind

/- Every locality is a suffix of the current scope. -/
theorem locality_suffix :
    (∀ {s A Γ Δ v t m}, ValTy sig s A Γ Δ v t m → m <:+ s) ∧
    (∀ {s A Γ Δ es c r m}, CompTy sig s A Γ Δ es c r m → m <:+ s) := by
  refine ⟨fun h => ?_, fun h => ?_⟩
  · refine ValTy.rec (motive_1 := fun s _ _ _ _ _ m _ => m <:+ s)
      (motive_2 := fun s _ _ _ _ _ _ m _ => m <:+ s)
      (motive_3 := fun s _ _ _ _ _ m _ => m <:+ s) (motive_4 := fun s _ _ _ _ _ m _ => m <:+ s)
      (motive_5 := fun s _ _ _ _ _ _ m _ => m <:+ s)
      (motive_6 := fun s _ _ _ _ _ _ _ _ m _ => m <:+ s)
      (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
      (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True) ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
    all_goals intros
    all_goals first | trivial | assumption | exact List.nil_suffix | skip
    all_goals first | (rename_i h1 h2; exact h2.trans h1) | (rename_i h; exact h)
  · refine CompTy.rec (motive_1 := fun s _ _ _ _ _ m _ => m <:+ s)
      (motive_2 := fun s _ _ _ _ _ _ m _ => m <:+ s)
      (motive_3 := fun s _ _ _ _ _ m _ => m <:+ s) (motive_4 := fun s _ _ _ _ _ m _ => m <:+ s)
      (motive_5 := fun s _ _ _ _ _ _ m _ => m <:+ s)
      (motive_6 := fun s _ _ _ _ _ _ _ _ m _ => m <:+ s)
      (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
      (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True) ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
    all_goals intros
    all_goals first | trivial | assumption | exact List.nil_suffix | skip
    all_goals first | (rename_i h1 h2; exact h2.trans h1) | (rename_i h; exact h)

theorem ValsTy.locality (h : ValsTy sig s A Γ Δ vs ts m) : m <:+ s := by
  refine ValsTy.rec (motive_1 := fun s _ _ _ _ _ m _ => m <:+ s)
    (motive_2 := fun s _ _ _ _ _ _ m _ => m <:+ s)
    (motive_3 := fun s _ _ _ _ _ m _ => m <:+ s) (motive_4 := fun s _ _ _ _ _ m _ => m <:+ s)
    (motive_5 := fun s _ _ _ _ _ _ m _ => m <:+ s)
    (motive_6 := fun s _ _ _ _ _ _ _ _ m _ => m <:+ s)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True) ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals first | trivial | assumption | exact List.nil_suffix | skip
  all_goals first | (rename_i h1 h2; exact h2.trans h1) | (rename_i h; exact h)

theorem ValTy.locality (h : ValTy sig s A Γ Δ v t m) : m <:+ s := locality_suffix.1 h
theorem CompTy.locality (h : CompTy sig s A Γ Δ es c r m) : m <:+ s := locality_suffix.2 h

mutual
theorem VWF.caps (hi : ∀ c, Resource.capability c ∈ s → Resource.capability c ∈ s') :
    VWF s B t → VWF s' B t
  | .tag => .tag
  | .tuple h => .tuple (VWFs.caps hi h)
  | .union a b => .union (VWF.caps hi a) (VWF.caps hi b)
  | .bot_v => .bot_v
  | .var h => .var h
  | .mu h => .mu (VWF.caps hi h)
  | .thunk h => .thunk (CWF.caps hi h)
  | .cap h => .cap (hi _ h)
theorem VWFs.caps (hi : ∀ c, Resource.capability c ∈ s → Resource.capability c ∈ s') :
    VWFs s B ts → VWFs s' B ts
  | .nil => .nil
  | .cons h hs => .cons (VWF.caps hi h) (VWFs.caps hi hs)
theorem CWF.caps (hi : ∀ c, Resource.capability c ∈ s → Resource.capability c ∈ s') :
    CWF s B r → CWF s' B r
  | .ret h => .ret (VWF.caps hi h)
  | .fn he hv hc hr => .fn (fun c hc => hi _ (he c hc)) (VWFs.caps hi hv) (CWFs.caps hi hc)
      (CWF.caps hi hr)
  | .bundle h hn => .bundle (TypeFieldsWF.caps hi h) hn
  | .handler h => .handler (VWF.caps hi h)
  | .bot_c => .bot_c
theorem CWFs.caps (hi : ∀ c, Resource.capability c ∈ s → Resource.capability c ∈ s') :
    CWFs s B rs → CWFs s' B rs
  | .nil => .nil
  | .cons h hs => .cons (CWF.caps hi h) (CWFs.caps hi hs)
theorem TypeFieldsWF.caps (hi : ∀ c, Resource.capability c ∈ s → Resource.capability c ∈ s') :
    TypeFieldsWF s B fs → TypeFieldsWF s' B fs
  | .nil => .nil
  | .cons h hs => .cons (CWF.caps hi h) (TypeFieldsWF.caps hi hs)
end

theorem VWF.suffix (h : m <:+ m') : VWF m B t → VWF m' B t :=
  VWF.caps fun _ hc => h.subset hc

mutual
/- Plain data mentions no capability, so its formation does not depend on the scope. -/
theorem VWF.plain : VWF m B t → t.plain = true → VWF [] B t
  | .tag, _ => .tag
  | .tuple h, hp => .tuple (VWFs.plain h (by simpa [VTy.plain] using hp))
  | .union a b, hp => by
    simp only [VTy.plain, Bool.and_eq_true] at hp; exact .union (VWF.plain a hp.1) (VWF.plain b hp.2)
  | .bot_v, _ => .bot_v
  | .var h, _ => .var h
  | .mu h, hp => .mu (VWF.plain h (by simpa [VTy.plain] using hp))
  | .thunk _, hp => by simp [VTy.plain] at hp
  | .cap _, hp => by simp [VTy.plain] at hp
theorem VWFs.plain : VWFs m B ts → VTys.plain ts = true → VWFs [] B ts
  | .nil, _ => .nil
  | .cons h hs, hp => by
    simp only [VTys.plain, Bool.and_eq_true] at hp; exact .cons (VWF.plain h hp.1) (VWFs.plain hs hp.2)
end

/- A value's type is formed in its locality (spec :210). -/
theorem ValTy.regular (h : ValTy sig s A Γ Δ v t m) : VWF m [] t := by
  refine ValTy.rec
    (motive_1 := fun _ _ _ _ _ t m _ => VWF m [] t)
    (motive_2 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ ts m _ => VWFs m [] ts)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True) (motive_5 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True) (motive_7 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?nil ?cons ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals try trivial
  all_goals try assumption
  · exact .tag
  · exact .cap (by assumption)
  · exact .tuple (by assumption)
  · exact .thunk (by assumption)
  case nil => exact .nil
  case cons =>
    rename_i hv _ hm hreg hregs
    exact .cons hreg (VWFs.caps (fun _ hc => hm.subset hc) hregs)

theorem TypeFieldsWF.mem (h : TypeFieldsWF s B fs) (hm : (tag, r) ∈ fs) : CWF s B r := by
  induction fs with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons hr hs =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact hr
      · exact ih hs hm

/- A computation's type is formed in its locality (spec :210). -/
theorem CompTy.regular (hsig : sig.WellFormed) (h : CompTy sig s A Γ Δ es c r m) : CWF m [] r := by
  refine CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ _ r m _ => CWF m [] r)
    (motive_3 := fun _ _ _ _ _ _ _ _ => True) (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ fs ts m _ => TypeFieldsWF m [] ts ∧ fs.map Prod.fst = ts.map Prod.fst)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?vvar ?vtag ?vcap ?vtuple ?vthunk ?vroll ?vunroll ?vsub ?vplain ?cvar ?cret ?clet ?cforce ?cfn ?capp ?cglobal
    ?cbundle ?cbapp ?cmatch ?cdup ?cdrop ?chandler ?cwith ?cabort ?cperform ?cframe ?csub ?ceff ?cplain ?cpbot ?cgbot ?cbot ?vsnil
    ?vscons ?csnil ?cscons ?fnil ?fcons ?knil ?kcons ?clmk ?bbody ?bbind ?frm h
  all_goals intros
  all_goals try trivial
  all_goals try assumption
  case cret => rename_i hv _; exact .ret hv.regular
  case cforce => rename_i hv _; cases hv.regular with | thunk h => exact h
  case capp => rename_i ih _ _; cases ih with | fn _ _ _ h => exact h
  case cbundle => rename_i hn ih; exact .bundle ih.1 (ih.2 ▸ hn)
  case cbapp => rename_i hm ih; cases ih with | bundle h _ => exact h.mem hm
  case cdrop => exact .ret (.tuple .nil)
  case chandler => rename_i hw _ _ _; exact .handler hw
  case cwith => rename_i hw _ _ _ _; exact .ret hw
  case cframe => rename_i hw _ _ _ _ _ _; exact .ret hw
  case cabort => exact .ret .bot_v
  case cperform =>
    rename_i ho _ _ _ _
    obtain ⟨d, hd, _, hm, _⟩ := ho
    exact .ret (VWF.suffix List.nil_suffix ((hsig.2.2 d hd).2.1 _ hm).2)
  case cplain => rename_i hp ih; cases ih with | ret h => exact .ret (VWF.plain h hp)
  case cpbot => exact .bot_c
  case cgbot => exact .bot_c
  case cbot => exact .bot_c
  case fnil => exact ⟨.nil, rfl⟩
  case fcons =>
    rename_i hm ih ihs
    exact ⟨.cons ih (TypeFieldsWF.caps (fun _ h => hm.subset h) ihs.1), by simp [ihs.2]⟩

/- A computation variable can be used only where its locality is part of the scope. -/
theorem comp_var_scope (h : CompTy sig s A Γ Δ es c r m) :
    ∀ i sc t, c = .var i → Δ[i]? = some (sc, t) → sc <:+ s := by
  comp_rec (fun _ _ _ _ _ _ _ _ => True)
    (fun s _ _ Δ _ c _ _ _ => ∀ i sc t, c = .var i → Δ[i]? = some (sc, t) → sc <:+ s) h
  all_goals intros
  all_goals first | trivial | simp_all

/- A thunk that uses a computation variable is at least as local as that variable. -/
theorem thunk_var_locality (h : ValTy sig s A Γ Δ v t m) :
    ∀ i sc r, v = .thunk (.var i) → Δ[i]? = some (sc, r) → sc <:+ m := by
  val_rec (fun _ _ _ Δ v _ m _ => ∀ i sc r, v = .thunk (.var i) → Δ[i]? = some (sc, r) → sc <:+ m)
    (fun _ _ _ _ _ _ _ _ _ => True) h
  case vthunk =>
    intros; rename_i hb _ i sc r he hd
    cases he
    exact comp_var_scope hb i sc r rfl hd
  case vsub =>
    intros; rename_i hm _ ih i sc r he hd
    exact (ih i sc r he hd).trans hm
  all_goals intros
  all_goals first | trivial | simp_all

/- Only the computation bottom is below the computation bottom. -/
theorem SubC.bot_inv (h : SubC r .bot_c) : r = .bot_c := by
  refine SubC.rec (motive_1 := fun _ _ _ => True)
    (motive_2 := fun r q _ => q = .bot_c → r = .bot_c)
    (motive_3 := fun _ _ _ => True) (motive_4 := fun _ _ _ => True) (motive_5 := fun _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h rfl
  all_goals intros
  all_goals simp_all

/- A supertype of plain data is reached only from plain data. -/
theorem SubV.plain_of (h : SubV a b) : b.plain = true → a.plain = true := by
  refine SubV.rec (motive_1 := fun a b _ => b.plain = true → a.plain = true)
    (motive_2 := fun r q _ => ∀ t, q = .ret t → t.plain = true → r = .bot_c ∨ ∃ t0, r = .ret t0 ∧ t0.plain = true)
    (motive_3 := fun as bs _ => VTys.plain bs = true → VTys.plain as = true)
    (motive_4 := fun _ _ _ => True) (motive_5 := fun _ _ _ => True) ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals simp_all [VTy.plain, VTys.plain]
  all_goals grind [SubC.bot_inv]

/- A subtype of plain data is plain data or the computation bottom. -/
theorem SubC.plain_of (h : SubC r (.ret t)) (hp : t.plain = true) :
    r = .bot_c ∨ ∃ t0, r = .ret t0 ∧ t0.plain = true := by
  refine SubC.rec (motive_1 := fun a b _ => b.plain = true → a.plain = true)
    (motive_2 := fun r q _ => ∀ t, q = .ret t → t.plain = true → r = .bot_c ∨ ∃ t0, r = .ret t0 ∧ t0.plain = true)
    (motive_3 := fun as bs _ => VTys.plain bs = true → VTys.plain as = true)
    (motive_4 := fun _ _ _ => True) (motive_5 := fun _ _ _ => True) ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ h t rfl hp
  all_goals intros
  all_goals simp_all [VTy.plain, VTys.plain]
  all_goals grind [SubC.bot_inv]

/- A thunk is never plain data. -/
theorem ValTy.thunk_not_plain (h : ValTy sig s A Γ Δ (.thunk c) t m) : t.plain = false := by
  suffices key : ∀ c', Val.thunk c = .thunk c' → t.plain = false from key c rfl
  val_rec (fun _ _ _ _ v t _ _ => ∀ c, v = .thunk c → t.plain = false) (fun _ _ _ _ _ _ _ _ _ => True) h
  case vsub =>
    intros; rename_i hs _ _ _ ih c he
    cases hu : VTy.plain _
    · rfl
    · exact absurd (hs.plain_of hu) (by simp [ih c he])
  all_goals intros
  all_goals first | trivial | simp_all [VTy.plain]

mutual
theorem VTy.plain_of_subst : ∀ (t : VTy), (t.subst x u).plain = true → t.plain = true
  | .tag _, _ => rfl
  | .tuple ts, h => by
    simp only [VTy.subst, VTy.plain] at h ⊢; exact VTys.plain_of_subst ts h
  | .union a b, h => by
    simp only [VTy.subst, VTy.plain, Bool.and_eq_true] at h ⊢
    exact ⟨VTy.plain_of_subst a h.1, VTy.plain_of_subst b h.2⟩
  | .bot_v, _ => rfl
  | .var _, _ => rfl
  | .mu y t, h => by
    simp only [VTy.subst] at h
    split at h
    · exact h
    · simp only [VTy.plain] at h ⊢; exact VTy.plain_of_subst t h
  | .thunk _, h => by simp [VTy.subst, VTy.plain] at h
  | .cap _, h => by simp [VTy.subst, VTy.plain] at h
theorem VTys.plain_of_subst : ∀ (ts : List VTy), VTys.plain (VTys.subst x u ts) = true →
    VTys.plain ts = true
  | [], _ => rfl
  | t :: ts, h => by
    simp only [VTys.subst, VTys.plain, Bool.and_eq_true] at h ⊢
    exact ⟨VTy.plain_of_subst t h.1, VTys.plain_of_subst ts h.2⟩
end

mutual
theorem VTy.plain_subst (hu : u.plain = true) : ∀ (t : VTy), t.plain = true → (t.subst x u).plain = true
  | .tag _, _ => rfl
  | .tuple ts, h => by
    simp only [VTy.subst, VTy.plain] at h ⊢; exact VTys.plain_subst hu ts h
  | .union a b, h => by
    simp only [VTy.subst, VTy.plain, Bool.and_eq_true] at h ⊢
    exact ⟨VTy.plain_subst hu a h.1, VTy.plain_subst hu b h.2⟩
  | .bot_v, _ => rfl
  | .var y, _ => by simp only [VTy.subst]; split <;> simp_all [VTy.plain]
  | .mu y t, h => by
    simp only [VTy.subst]
    split
    · exact h
    · simp only [VTy.plain] at h ⊢; exact VTy.plain_subst hu t h
  | .thunk _, h => by simp [VTy.plain] at h
  | .cap _, h => by simp [VTy.plain] at h
theorem VTys.plain_subst (hu : u.plain = true) : ∀ (ts : List VTy), VTys.plain ts = true →
    VTys.plain (VTys.subst x u ts) = true
  | [], _ => rfl
  | t :: ts, h => by
    simp only [VTys.subst, VTys.plain, Bool.and_eq_true] at h ⊢
    exact ⟨VTy.plain_subst hu t h.1, VTys.plain_subst hu ts h.2⟩
end

/- Plain data is global (spec :180): a plain value is typed at locality `[]` in the empty
scope, from where it transports to any scope. -/
theorem ValTy.global (h : ValTy sig s A Γ Δ v t m) (hp : t.plain = true) :
    ValTy sig [] [] Γ Δ v t [] := by
  refine ValTy.rec (motive_1 := fun _ _ Γ Δ v t _ _ => t.plain = true → ValTy sig [] [] Γ Δ v t [])
    (motive_2 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_3 := fun _ _ Γ Δ vs ts _ _ => VTys.plain ts = true → ValsTy sig [] [] Γ Δ vs ts [])
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ _ => True) (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?vvar ?vtag ?vcap ?vtuple ?vthunk ?vroll ?vunroll ?vsub ?vplain ?cvar ?cret ?clet ?cforce ?cfn ?capp ?cglobal ?cbundle ?cbapp ?cmatch ?cdup ?cdrop ?chandler ?cwith ?cabort ?cperform ?cframe ?csub ?ceff ?cplain ?cpbot ?cgbot ?cbot ?vsnil ?vscons ?csnil ?cscons ?fnil ?fcons ?knil ?kcons ?clmk ?bbody ?bbind ?frm h hp
  case vvar =>
    intros; rename_i hi _ hw hp
    exact .plainVar hi hp (VWF.plain hw hp)
  case vtag => intros; exact .tag
  case vcap => intros; simp_all [VTy.plain]
  case vtuple =>
    intros; rename_i ih hp
    exact .tuple (ih (by simpa [VTy.plain] using hp))
  case vthunk => intros; simp_all [VTy.plain]
  case vroll =>
    intros; rename_i hw _ ih hp
    exact .roll (VWF.plain hw hp) (ih (VTy.plain_subst hp _ (by simpa [VTy.plain] using hp)))
  case vunroll =>
    intros; rename_i hw hwu ih hp
    rename_i x t0 _ _
    have hmu : VTy.plain (.mu x t0) = true := by
      simp only [VTy.plain]; exact VTy.plain_of_subst _ hp
    exact .unroll (ih hmu) (VWF.plain hw hmu) (VWF.plain hwu hp)
  case vsub =>
    intros; rename_i hs hw _ _ ih hp
    exact .sub (ih (hs.plain_of hp)) hs (VWF.plain hw hp) (List.suffix_refl _) (List.suffix_refl _)
  case vplain => intros; rename_i hi hp hw _; exact .plainVar hi hp hw
  case vsnil => intros; exact .nil
  case vscons =>
    intros; rename_i ih1 ih2 hp
    simp only [VTys.plain, Bool.and_eq_true] at hp
    exact .cons (ih1 hp.1) (ih2 hp.2) (List.suffix_refl _)
  all_goals intros; trivial

theorem ret_thunk_var_locality (h : CompTy sig s A Γ Δ es c r m) :
    ∀ i sc t, c = .ret (.thunk (.var i)) → Δ[i]? = some (sc, t) → sc <:+ m := by
  suffices key : (∀ i sc t, c = .ret (.thunk (.var i)) → Δ[i]? = some (sc, t) → sc <:+ m) ∧
      (∀ c' t, c = .ret (.thunk c') → r = .ret t → t.plain = false) ∧
      (∀ v, c = .ret v → r ≠ .bot_c) from key.1
  comp_rec (fun _ _ _ _ _ _ _ _ => True)
    (fun _ _ _ Δ _ c r m _ => (∀ i sc t, c = .ret (.thunk (.var i)) → Δ[i]? = some (sc, t) → sc <:+ m) ∧
      (∀ c' t, c = .ret (.thunk c') → r = .ret t → t.plain = false) ∧
      (∀ v, c = .ret v → r ≠ .bot_c)) h
  case cret =>
    intros; rename_i hv _
    refine ⟨fun i sc t he hd => ?_, fun c' t he hr => ?_, fun _ _ h => by cases h⟩
    · cases he
      exact thunk_var_locality hv i sc t rfl hd
    · cases he; cases hr; exact hv.thunk_not_plain
  case csub =>
    intros; rename_i hs _ hm _ ih
    refine ⟨fun i sc t he hd => (ih.1 i sc t he hd).trans hm, fun c' t he hr => ?_,
      fun v he hb => ih.2.2 v he (by subst hb; exact hs.bot_inv)⟩
    subst hr
    cases hp : t.plain
    · rfl
    · rcases hs.plain_of hp with rfl | ⟨t0, rfl, hp0⟩
      · exact absurd rfl (ih.2.2 _ he)
      · exact absurd (ih.2.1 c' t0 he rfl) (by simp [hp0])
  case cplain =>
    intros; rename_i hp ih
    refine ⟨fun i sc t he hd => by subst he; exact absurd (ih.2.1 _ _ rfl rfl) (by simp [hp]),
      fun c' t he hr => absurd (ih.2.1 c' _ he rfl) (by cases hr; simp [hp]), fun _ _ h => by cases h⟩
  all_goals intros
  all_goals first | trivial | simp_all

/- A computation parameter cannot escape its call inside a thunk (spec :230): the thunk
would be local to the call scope, and a call result is not. -/
theorem thunk_param_escape_absurd (h : CompTy sig s A Γ Δ es c r m) :
    ∀ param, c = .fn [] [] [param] (.ret (.thunk (.var 0))) → False := by
  comp_rec (fun _ _ _ _ _ _ _ _ => True)
    (fun _ _ _ _ _ c _ _ _ => ∀ param, c = .fn [] [] [param] (.ret (.thunk (.var 0))) → False) h
  case cfn =>
    intros; rename_i hb hm' _ param he
    cases he
    have hl := ret_thunk_var_locality hb 0 _ param rfl rfl
    have h1 := (hl.trans hm').length_le
    simp [Scope.shift] at h1
    omega
  all_goals intros
  all_goals first | trivial | simp_all

theorem subC_effects_empty (h : SubC a b) (he : b.effects = []) : a.effects = [] :=
  included_nil (by simpa only [he] using subC_effects h)

theorem subCs_effects_empty (h : SubCs as bs) :
    (∀ r ∈ bs, r.effects = []) → ∀ r ∈ as, r.effects = [] := by
  induction h using SubCs.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all
  all_goals grind [subC_effects_empty]

def PureComputationParameters : CTy → Prop
  | .fn _ _ cs _ => ∀ r ∈ cs, r.effects = []
  | _ => False

theorem subC_pureParameters (h : SubC a b) :
    PureComputationParameters a → PureComputationParameters b := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [PureComputationParameters]
  case fn => exact subCs_effects_empty (by assumption)
  all_goals grind

theorem literal_pureParameters (h : CompTy sig s A Γ Δ es c r m) :
    ∀ fs vs cs b, c = .fn fs vs cs b → (∀ t ∈ cs, t.effects = []) →
      PureComputationParameters r := by
  comp_rec (fun _ _ _ _ _ _ _ _ => True)
    (fun _ _ _ _ _ c r _ _ => ∀ fs vs cs b, c = .fn fs vs cs b → (∀ t ∈ cs, t.effects = []) →
      PureComputationParameters r) h
  all_goals intros
  all_goals try trivial
  all_goals simp_all
  all_goals first | assumption | grind [subC_pureParameters]

theorem literal_single_pureParameter (h : CompTy sig s A Γ Δ es c r m)
    (he : c = .fn [] [] [param] b) (hp : param.effects = []) :
    PureComputationParameters r :=
  literal_pureParameters h [] [] [param] b he (by simpa using hp)

/- Exhaustiveness supplies a witness; list order supplies its first occurrence. -/
theorem first_match_exists (bs : List (Pat × Comp)) (w : Val)
    (h : ∃ pat b captures, (pat, b) ∈ bs ∧ Matches pat w captures) :
    ∃ pre pat b post captures,
      bs = pre ++ (pat, b) :: post ∧
      (∀ p body, (p, body) ∈ pre → ¬ ∃ caps, Matches p w caps) ∧
      Matches pat w captures := by
  classical
  induction bs with
  | nil => simp at h
  | cons pb bs ih =>
    obtain ⟨pat, b⟩ := pb
    by_cases hm : ∃ caps, Matches pat w caps
    · obtain ⟨caps, hm⟩ := hm
      exact ⟨[], pat, b, bs, caps, rfl, by simp, hm⟩
    · obtain ⟨p, body, caps, hmem, hmatch⟩ := h
      have htail : (p, body) ∈ bs := by
        rcases List.mem_cons.mp hmem with heq | ht
        · cases heq
          exact False.elim (hm ⟨caps, hmatch⟩)
        · exact ht
      obtain ⟨pre, p, body, post, caps, he, hpre, hmatch⟩ :=
        ih ⟨p, body, caps, htail, hmatch⟩
      refine ⟨(pat, b) :: pre, p, body, post, caps, ?_, ?_, hmatch⟩
      · simp [he]
      · intro p body hp
        rcases List.mem_cons.mp hp with heq | ht
        · cases heq
          exact hm
        · exact hpre p body ht

end Lumo.Soundness.Unified
